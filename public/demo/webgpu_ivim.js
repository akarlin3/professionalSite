/* ============================================================================
 * WebGPU Accelerated Bounded Bi-Exponential IVIM Fitting Engine (v8)
 * - Self-contained WGSL compute shader (@workgroup_size(64), 2D dispatch)
 * - Numerical parity with ivim_worker.js via rescaled (D*1e3, Dstar*1e3, f) LM
 * - Automatic error-scoped fallback to CPU Web Worker if adapter/device/shader fails
 * ============================================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.WebGPUIVIM = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const WORKGROUP_SIZE = 64;
  const MAX_WG_PER_DIM = 65535;
  const MAX_MEAS = 64;

  const WGSL_IVIM_SHADER = /* wgsl */ `
struct Uniforms {
  nVoxels : u32,
  nB      : u32,
  estCode : u32, // 0 = nlls, 1 = segmented, 2 = map
  pad0    : u32,
};

@group(0) @binding(0) var<uniform> u : Uniforms;
@group(0) @binding(1) var<storage, read> schedData : array<f32>;   // [b, wp, wt] per meas
@group(0) @binding(2) var<storage, read> sigData   : array<f32>;   // normalized y per voxel*nB
@group(0) @binding(3) var<storage, read_write> outFits : array<f32>; // [D, Ds, f, sigmaHat, rail]

fn clamp_d(v: f32) -> f32 { return clamp(v, 0.1, 4.0); }
fn clamp_ds(v: f32) -> f32 { return clamp(v, 3.0, 150.0); }
fn clamp_f(v: f32) -> f32 { return clamp(v, 0.0, 0.70); }

fn solve_sym3(
  a00: f32, a01: f32, a02: f32,
  a11: f32, a12: f32, a22: f32,
  r0: f32, r1: f32, r2: f32
) -> vec4<f32> {
  // Cofactor / Cramer solve for symmetric 3x3; w > 0.5 indicates success
  let c00 = a11 * a22 - a12 * a12;
  let c01 = a02 * a12 - a01 * a22;
  let c02 = a01 * a12 - a02 * a11;
  let det = a00 * c00 + a01 * c01 + a02 * c02;
  if (abs(det) < 1e-12) {
    return vec4<f32>(0.0, 0.0, 0.0, 0.0);
  }
  let invDet = 1.0 / det;
  let c11 = a00 * a22 - a02 * a02;
  let c12 = a01 * a02 - a00 * a12;
  let c22 = a00 * a11 - a01 * a01;
  let x0 = (c00 * r0 + c01 * r1 + c02 * r2) * invDet;
  let x1 = (c01 * r0 + c11 * r1 + c12 * r2) * invDet;
  let x2 = (c02 * r0 + c12 * r1 + c22 * r2) * invDet;
  return vec4<f32>(x0, x1, x2, 1.0);
}

fn eval_cost(
  vBase: u32,
  nB: u32,
  d_e3: f32,
  ds_e3: f32,
  f: f32,
  estCode: u32
) -> f32 {
  var rss: f32 = 0.0;
  for (var m: u32 = 0u; m < nB; m = m + 1u) {
    let sBase = m * 3u;
    let bs = schedData[sBase] * 0.001;
    let wp = schedData[sBase + 1u];
    let wt = schedData[sBase + 2u];
    let ed = exp(-bs * d_e3);
    let eds = exp(-bs * ds_e3);
    let pred = f * wp * eds + (1.0 - f) * wt * ed;
    let r = pred - sigData[vBase + m];
    rss = rss + r * r;
  }
  if (estCode == 2u) {
    // Weakly informative physiological MAP penalty matching ivim_worker.js
    let pd = (d_e3 - 1.1) / 0.6;
    let pds = (ds_e3 - 45.0) / 35.0;
    let pf = (f - 0.20) / 0.15;
    rss = rss + 0.0018 * (pd * pd + pds * pds + pf * pf);
  }
  return rss;
}

@compute @workgroup_size(64)
fn main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(num_workgroups) numWg: vec3<u32>
) {
  let stride = numWg.x * 64u;
  let vIdx = gid.y * stride + gid.x;
  if (vIdx >= u.nVoxels) {
    return;
  }

  let nB = min(u.nB, 64u);
  let vBase = vIdx * u.nB;

  // Step 1: High-b log-linear weighted regression for (D_seg, f_seg)
  var sumW: f32 = 0.0;
  var sumB: f32 = 0.0;
  var sumY: f32 = 0.0;
  var sumBB: f32 = 0.0;
  var sumBY: f32 = 0.0;
  var hiCnt: u32 = 0u;
  var minB: f32 = 1e9;
  var sAtMinB: f32 = 1.0;

  for (var m: u32 = 0u; m < nB; m = m + 1u) {
    let b = schedData[m * 3u];
    let y = max(sigData[vBase + m], 1e-5);
    if (b < minB) {
      minB = b;
      sAtMinB = y;
    }
    if (b >= 200.0) {
      let wt = schedData[m * 3u + 2u];
      let lny = log(y / max(wt, 1e-4));
      let bs = b * 0.001;
      let w = y * y;
      sumW = sumW + w;
      sumB = sumB + w * bs;
      sumY = sumY + w * lny;
      sumBB = sumBB + w * bs * bs;
      sumBY = sumBY + w * bs * lny;
      hiCnt = hiCnt + 1u;
    }
  }

  if (hiCnt < 2u && nB >= 3u) {
    sumW = 0.0; sumB = 0.0; sumY = 0.0; sumBB = 0.0; sumBY = 0.0;
    let startIdx = nB / 2u;
    for (var m: u32 = startIdx; m < nB; m = m + 1u) {
      let b = schedData[m * 3u];
      let wt = schedData[m * 3u + 2u];
      let y = max(sigData[vBase + m], 1e-5);
      let lny = log(y / max(wt, 1e-4));
      let bs = b * 0.001;
      let w = y * y;
      sumW = sumW + w;
      sumB = sumB + w * bs;
      sumY = sumY + w * lny;
      sumBB = sumBB + w * bs * bs;
      sumBY = sumBY + w * bs * lny;
    }
  }

  var d_e3: f32 = 1.1;
  var f_est: f32 = 0.20;
  let denom = sumW * sumBB - sumB * sumB;
  if (sumW > 1e-8 && abs(denom) > 1e-10) {
    let slope = (sumW * sumBY - sumB * sumY) / denom;
    let intercept = (sumY - slope * sumB) / sumW;
    d_e3 = clamp_d(-slope);
    let oneMinusF = clamp(exp(intercept) / max(sAtMinB, 1e-4), 0.30, 1.0);
    f_est = clamp_f(1.0 - oneMinusF);
  }

  // Rough low-b perfusion decay estimate for Ds_seg
  var ds_sum: f32 = 0.0;
  var ds_cnt: f32 = 0.0;
  let sDen = max(f_est * sAtMinB, 0.03);
  for (var m: u32 = 0u; m < nB; m = m + 1u) {
    let b = schedData[m * 3u];
    if (b > 0.5 && b <= 105.0) {
      let wp = schedData[m * 3u + 1u];
      let wt = schedData[m * 3u + 2u];
      let slowPart = (1.0 - f_est) * wt * exp(-(b * 0.001) * d_e3);
      let perf = max(sigData[vBase + m] - slowPart, 1e-4);
      let ratio = clamp(perf / max(sDen * wp, 1e-4), 0.02, 0.99);
      let est = clamp_ds(-log(ratio) / (b * 0.001));
      ds_sum = ds_sum + est;
      ds_cnt = ds_cnt + 1.0;
    }
  }
  var ds_e3: f32 = select(35.0, clamp_ds(ds_sum / max(ds_cnt, 1.0)), ds_cnt > 0.5);

  if (u.estCode != 1u) {
    // Step 2: Multi-start seed selection across physiological D* range
    var bestCost: f32 = eval_cost(vBase, nB, d_e3, ds_e3, f_est, u.estCode);
    var bestD: f32 = d_e3;
    var bestDs: f32 = ds_e3;
    var bestF: f32 = f_est;

    var seeds = array<f32, 4>(8.0, 22.0, 52.0, 105.0);
    for (var si: u32 = 0u; si < 4u; si = si + 1u) {
      let cDs = seeds[si];
      let sc = eval_cost(vBase, nB, d_e3, cDs, f_est, u.estCode);
      if (sc < bestCost) {
        bestCost = sc;
        bestDs = cDs;
      }
    }
    d_e3 = bestD;
    ds_e3 = bestDs;
    f_est = bestF;

    // Step 3: 28 bounded damped Levenberg-Marquardt iterations in rescaled coordinates
    var lambda: f32 = 1e-3;
    for (var it: u32 = 0u; it < 28u; it = it + 1u) {
      var h00: f32 = 1e-7;
      var h01: f32 = 0.0;
      var h02: f32 = 0.0;
      var h11: f32 = 1e-7;
      var h12: f32 = 0.0;
      var h22: f32 = 1e-7;
      var g0: f32 = 0.0;
      var g1: f32 = 0.0;
      var g2: f32 = 0.0;

      for (var m: u32 = 0u; m < nB; m = m + 1u) {
        let sBase = m * 3u;
        let bs = schedData[sBase] * 0.001;
        let wp = schedData[sBase + 1u];
        let wt = schedData[sBase + 2u];
        let ed = exp(-bs * d_e3);
        let eds = exp(-bs * ds_e3);
        let pred = f_est * wp * eds + (1.0 - f_est) * wt * ed;
        let r = pred - sigData[vBase + m];

        let j0 = -(1.0 - f_est) * wt * bs * ed;
        let j1 = -f_est * wp * bs * eds;
        let j2 = wp * eds - wt * ed;

        h00 = h00 + j0 * j0;
        h01 = h01 + j0 * j1;
        h02 = h02 + j0 * j2;
        h11 = h11 + j1 * j1;
        h12 = h12 + j1 * j2;
        h22 = h22 + j2 * j2;

        g0 = g0 + j0 * r;
        g1 = g1 + j1 * r;
        g2 = g2 + j2 * r;
      }

      if (u.estCode == 2u) {
        h00 = h00 + 0.005;
        h11 = h11 + 1.5e-6;
        h22 = h22 + 0.08;
        g0 = g0 + 0.005 * (d_e3 - 1.1);
        g1 = g1 + 1.5e-6 * (ds_e3 - 45.0);
        g2 = g2 + 0.08 * (f_est - 0.20);
      }

      let lock0 = (d_e3 <= 0.10001 && g0 > 0.0) || (d_e3 >= 3.99999 && g0 < 0.0);
      let lock1 = (ds_e3 <= 3.0001 && g1 > 0.0) || (ds_e3 >= 149.999 && g1 < 0.0);
      let lock2 = (f_est <= 0.00001 && g2 > 0.0) || (f_est >= 0.69999 && g2 < 0.0);

      var a00 = h00 + max(h00 * lambda, 1e-6);
      var a11 = h11 + max(h11 * lambda, 1e-6);
      var a22 = h22 + max(h22 * lambda, 1e-6);
      var a01 = h01;
      var a02 = h02;
      var a12 = h12;
      var rhs0 = -g0;
      var rhs1 = -g1;
      var rhs2 = -g2;

      if (lock0) { a00 = 1.0; a01 = 0.0; a02 = 0.0; rhs0 = 0.0; }
      if (lock1) { a11 = 1.0; a01 = 0.0; a12 = 0.0; rhs1 = 0.0; }
      if (lock2) { a22 = 1.0; a02 = 0.0; a12 = 0.0; rhs2 = 0.0; }

      let step = solve_sym3(
        a00, a01, a02,
        a11, a12, a22,
        rhs0, rhs1, rhs2
      );

      if (step.w < 0.5) {
        lambda = min(lambda * 4.0, 1e6);
        continue;
      }

      let candD = clamp_d(d_e3 + step.x);
      let candDs = clamp_ds(ds_e3 + step.y);
      let candF = clamp_f(f_est + step.z);
      let candCost = eval_cost(vBase, nB, candD, candDs, candF, u.estCode);

      if (candCost < bestCost) {
        let deltaMax = max(abs(candD - d_e3), max(abs(candDs - ds_e3) * 0.05, abs(candF - f_est)));
        d_e3 = candD;
        ds_e3 = candDs;
        f_est = candF;
        bestCost = candCost;
        lambda = max(lambda * 0.35, 1e-6);
        if (deltaMax < 1e-5) {
          break;
        }
      } else {
        lambda = min(lambda * 4.0, 1e6);
      }
    }
  }

  // Final residual sigmaHat and railing status
  var finalRss: f32 = 0.0;
  for (var m: u32 = 0u; m < nB; m = m + 1u) {
    let sBase = m * 3u;
    let bs = schedData[sBase] * 0.001;
    let wp = schedData[sBase + 1u];
    let wt = schedData[sBase + 2u];
    let pred = f_est * wp * exp(-bs * ds_e3) + (1.0 - f_est) * wt * exp(-bs * d_e3);
    let r = pred - sigData[vBase + m];
    finalRss = finalRss + r * r;
  }
  let dof = max(f32(nB) - 3.0, 1.0);
  let sigmaHat = sqrt(finalRss / dof);

  var railCode: f32 = 0.0;
  if (ds_e3 <= 3.05) {
    railCode = -1.0;
  } else if (ds_e3 >= 149.5) {
    railCode = 1.0;
  }

  let outBase = vIdx * 5u;
  outFits[outBase + 0u] = d_e3 * 0.001;
  outFits[outBase + 1u] = ds_e3 * 0.001;
  outFits[outBase + 2u] = f_est;
  outFits[outBase + 3u] = sigmaHat;
  outFits[outBase + 4u] = railCode;
}
`;

  const state = {
    probed: false,
    supported: false,
    forceCpu: false,
    reason: 'Not probed yet',
    adapterLabel: '',
    device: null,
    pipeline: null,
    bindGroupLayout: null,
    queue: Promise.resolve(),
  };

  function getStatus() {
    const useGpu = state.supported && !state.forceCpu && Boolean(state.pipeline);
    return {
      probed: state.probed,
      supported: state.supported,
      forceCpu: state.forceCpu,
      activeBackend: useGpu ? 'webgpu' : 'cpu',
      badgeText: useGpu ? 'Compute: WebGPU' : 'Compute: CPU Web Worker',
      reason: state.forceCpu ? 'Forced CPU fallback enabled' : state.reason,
      adapterLabel: state.adapterLabel,
    };
  }

  function setForceCpu(flag) {
    state.forceCpu = Boolean(flag);
    return getStatus();
  }

  function isForceCpu() {
    return state.forceCpu;
  }

  function canUseWebGPU() {
    return Boolean(state.supported && !state.forceCpu && state.device && state.pipeline);
  }

  async function probe() {
    if (state.probed) return getStatus();
    state.probed = true;

    if (typeof navigator === 'undefined' || !navigator.gpu || typeof navigator.gpu.requestAdapter !== 'function') {
      state.supported = false;
      state.reason = 'navigator.gpu unavailable';
      return getStatus();
    }

    try {
      let adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) adapter = await navigator.gpu.requestAdapter();
      if (!adapter) {
        state.supported = false;
        state.reason = 'No WebGPU adapter found';
        return getStatus();
      }

      const device = await adapter.requestDevice();
      device.lost.then(() => {
        state.supported = false;
        state.device = null;
        state.pipeline = null;
        state.reason = 'WebGPU device lost — fell back to CPU Web Worker';
      });

      device.pushErrorScope('validation');
      const shaderModule = device.createShaderModule({ code: WGSL_IVIM_SHADER });
      const bgl = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
          { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
          { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        ],
      });
      const pipeline = device.createComputePipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
        compute: { module: shaderModule, entryPoint: 'main' },
      });
      const err = await device.popErrorScope();
      if (err) {
        state.supported = false;
        state.reason = `WGSL validation failed: ${err.message || err}`;
        return getStatus();
      }

      state.device = device;
      state.bindGroupLayout = bgl;
      state.pipeline = pipeline;
      state.supported = true;
      state.adapterLabel = adapter.info && adapter.info.description ? adapter.info.description : 'WebGPU Adapter';
      state.reason = 'WebGPU compute shader compiled';
    } catch (err) {
      state.supported = false;
      state.device = null;
      state.pipeline = null;
      state.reason = err && err.message ? err.message : 'WebGPU initialization failed';
    }

    return getStatus();
  }

  function runBatchInternal(schedule, normSignals, nVoxels, estimator) {
    return new Promise((resolve, reject) => {
      state.queue = state.queue.then(async () => {
        const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (!canUseWebGPU()) {
          throw new Error('WebGPU backend unavailable');
        }
        if (!schedule || !schedule.b || schedule.b.length < 3 || schedule.b.length > MAX_MEAS) {
          throw new Error(`Unsupported measurement count for WebGPU shader (${schedule && schedule.b ? schedule.b.length : 0})`);
        }
        if (!(nVoxels > 0)) {
          resolve({
            backend: 'WebGPU',
            nVoxels: 0,
            D: new Float32Array(0),
            Ds: new Float32Array(0),
            f: new Float32Array(0),
            sigmaHat: new Float32Array(0),
            railedLo: new Uint8Array(0),
            railedHi: new Uint8Array(0),
            elapsedMs: 0,
          });
          return;
        }

        const device = state.device;
        const nB = schedule.b.length;
        const estCode = estimator === 'segmented' ? 1 : estimator === 'map' ? 2 : 0;

        const schedPacked = new Float32Array(nB * 3);
        for (let m = 0; m < nB; m++) {
          schedPacked[m * 3 + 0] = schedule.b[m];
          schedPacked[m * 3 + 1] = schedule.wp ? schedule.wp[m] : 1.0;
          schedPacked[m * 3 + 2] = schedule.wt ? schedule.wt[m] : 1.0;
        }

        const sigIn = normSignals instanceof Float32Array ? normSignals : new Float32Array(normSignals);
        const uniformArr = new Uint32Array([nVoxels >>> 0, nB >>> 0, estCode >>> 0, 0]);
        const outByteLen = Math.max(20, nVoxels * 5 * 4);

        const buffersToDestroy = [];
        try {
          device.pushErrorScope('out-of-memory');
          device.pushErrorScope('validation');

          const uBuf = device.createBuffer({
            size: 16,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
          });
          buffersToDestroy.push(uBuf);
          device.queue.writeBuffer(uBuf, 0, uniformArr);

          const schedBuf = device.createBuffer({
            size: Math.max(16, Math.ceil(schedPacked.byteLength / 4) * 4),
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
          });
          buffersToDestroy.push(schedBuf);
          device.queue.writeBuffer(schedBuf, 0, schedPacked);

          const sigBuf = device.createBuffer({
            size: Math.max(16, Math.ceil((nVoxels * nB * 4) / 4) * 4),
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
          });
          buffersToDestroy.push(sigBuf);
          device.queue.writeBuffer(sigBuf, 0, sigIn.subarray(0, nVoxels * nB));

          const outBuf = device.createBuffer({
            size: outByteLen,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
          });
          buffersToDestroy.push(outBuf);

          const readBuf = device.createBuffer({
            size: outByteLen,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
          });
          buffersToDestroy.push(readBuf);

          const bg = device.createBindGroup({
            layout: state.bindGroupLayout,
            entries: [
              { binding: 0, resource: { buffer: uBuf } },
              { binding: 1, resource: { buffer: schedBuf } },
              { binding: 2, resource: { buffer: sigBuf } },
              { binding: 3, resource: { buffer: outBuf } },
            ],
          });

          const totalWg = Math.ceil(nVoxels / WORKGROUP_SIZE);
          const wgX = Math.min(totalWg, MAX_WG_PER_DIM);
          const wgY = Math.ceil(totalWg / MAX_WG_PER_DIM);

          const enc = device.createCommandEncoder();
          const pass = enc.beginComputePass();
          pass.setPipeline(state.pipeline);
          pass.setBindGroup(0, bg);
          pass.dispatchWorkgroups(wgX, wgY, 1);
          pass.end();
          enc.copyBufferToBuffer(outBuf, 0, readBuf, 0, outByteLen);
          device.queue.submit([enc.finish()]);

          const valErr = await device.popErrorScope();
          const oomErr = await device.popErrorScope();
          if (valErr || oomErr) {
            throw new Error(`WebGPU runtime error: ${(valErr || oomErr).message || valErr || oomErr}`);
          }

          await readBuf.mapAsync(GPUMapMode.READ);
          const mapped = new Float32Array(readBuf.getMappedRange());
          const rawOut = new Float32Array(mapped);
          readBuf.unmap();

          const D = new Float32Array(nVoxels);
          const Ds = new Float32Array(nVoxels);
          const f = new Float32Array(nVoxels);
          const sigmaHat = new Float32Array(nVoxels);
          const railedLo = new Uint8Array(nVoxels);
          const railedHi = new Uint8Array(nVoxels);

          for (let i = 0; i < nVoxels; i++) {
            const b = i * 5;
            D[i] = rawOut[b + 0];
            Ds[i] = rawOut[b + 1];
            f[i] = rawOut[b + 2];
            sigmaHat[i] = rawOut[b + 3];
            const rCode = rawOut[b + 4];
            railedLo[i] = rCode < -0.5 ? 1 : 0;
            railedHi[i] = rCode > 0.5 ? 1 : 0;
          }

          const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
          resolve({
            backend: 'WebGPU',
            nVoxels,
            D,
            Ds,
            f,
            sigmaHat,
            railedLo,
            railedHi,
            elapsedMs,
          });
        } finally {
          for (let i = 0; i < buffersToDestroy.length; i++) {
            try {
              buffersToDestroy[i].destroy();
            } catch (_) {}
          }
        }
      }).catch((err) => {
        if (/validation|device lost|out-of-memory/i.test(String(err && err.message))) {
          state.supported = false;
          state.reason = err.message;
        }
        reject(err);
      });
    });
  }

  async function fitVoxelBatch(schedule, normSignals, nVoxels, estimator = 'nlls') {
    if (!state.probed) await probe();
    return runBatchInternal(schedule, normSignals, nVoxels, estimator);
  }

  return {
    WGSL_IVIM_SHADER,
    probe,
    getStatus,
    setForceCpu,
    isForceCpu,
    canUseWebGPU,
    fitVoxelBatch,
  };
});
