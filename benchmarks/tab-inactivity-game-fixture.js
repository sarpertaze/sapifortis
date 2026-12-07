"use strict";

const canvas = document.querySelector("canvas");
const steer = document.querySelector("#steer");
const width = canvas.width;
const height = canvas.height;
const bodies = 192;
const vertices = new Float32Array((bodies + 1) * 3 * 5);
const clearColor = { r: 0.025, g: 0.04, b: 0.07, a: 1 };
let phase;

function triangle(index, x, y, radius, color) {
  vertices.set([x, y + radius, ...color, x - radius, y - radius, ...color, x + radius, y - radius, ...color], index * 15);
}

function scene(t, playerX) {
  for (let index = 0; index < bodies; index += 1) {
    const x = ((index * 73) % 251) / 130 - 0.97;
    const y = (((index * 71) % 223) / 223 + t * 0.2) % 1 * 2 - 1;
    triangle(index, x, y, 0.012 + (index % 3) * 0.006, [0.10, 0.64, 0.96]);
  }
  triangle(bodies, playerX, -0.69, 0.075, [0.99, 0.77, 0.15]);
}

function pixel(playerX) {
  return { x: Math.floor((playerX + 1) * width / 2), y: Math.floor((1 - 0.69) * height / 2) };
}

function webgl() {
  const options = { alpha: false, antialias: false };
  const gl2 = canvas.getContext("webgl2", options);
  const gl = gl2 || canvas.getContext("webgl", options);
  if (!gl) return { unavailable: "WebGL 2 and WebGL 1 contexts are unavailable" };

  const shader = (type, source) => {
    const handle = gl.createShader(type);
    gl.shaderSource(handle, source);
    gl.compileShader(handle);
    if (!gl.getShaderParameter(handle, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(handle));
    return handle;
  };
  const vertex = gl2 ? `#version 300 es
    in vec2 position; in vec3 color; out vec3 tint;
    void main() { gl_Position = vec4(position, 0., 1.); tint = color; }`
    : `attribute vec2 position; attribute vec3 color; varying vec3 tint;
    void main() { gl_Position = vec4(position, 0., 1.); tint = color; }`;
  const fragment = gl2 ? `#version 300 es
    precision mediump float; in vec3 tint; out vec4 pixelColor; void main() { pixelColor = vec4(tint, 1.); }`
    : `precision mediump float; varying vec3 tint; void main() { gl_FragColor = vec4(tint, 1.); }`;
  const program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, vertex));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, gl.DYNAMIC_DRAW);
  for (const [attribute, size, offset] of [["position", 2, 0], ["color", 3, 8]]) {
    const location = gl.getAttribLocation(program, attribute);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 20, offset);
  }
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  return {
    detail: {
      api: gl2 ? "WebGL 2" : "WebGL 1",
      version: gl.getParameter(gl.VERSION),
      vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      unmaskedRendererAvailable: Boolean(debug),
    },
    draw(readAt) {
      if (gl.isContextLost()) throw new Error("WebGL context lost during the workload");
      gl.clearColor(clearColor.r, clearColor.g, clearColor.b, clearColor.a);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);
      gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 5);
      if (!readAt) return;
      const bytes = new Uint8Array(4);
      gl.readPixels(readAt.x, readAt.y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      const error = gl.getError();
      if (error !== gl.NO_ERROR) throw new Error(`WebGL error ${error}`);
      return Array.from(bytes);
    },
  };
}

async function webgpu() {
  if (!navigator.gpu) return { unavailable: "navigator.gpu is unavailable" };
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) return { unavailable: "WebGPU did not return an adapter with the requested preference" };
  const device = await adapter.requestDevice();
  const errors = [];
  device.addEventListener("uncapturederror", (event) => errors.push(event.error.message));
  void device.lost.then((info) => errors.push(`WebGPU device lost: ${info.reason}: ${info.message}`));
  const context = canvas.getContext("webgpu");
  if (!context) return { unavailable: "WebGPU canvas context is unavailable" };
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const shader = device.createShaderModule({ code: `
    struct Vertex { @builtin(position) point: vec4<f32>, @location(0) tint: vec3<f32> }
    @vertex fn vertex(@location(0) position: vec2<f32>, @location(1) color: vec3<f32>) -> Vertex {
      var out: Vertex; out.point = vec4<f32>(position, 0., 1.); out.tint = color; return out;
    }
    @fragment fn fragment(in: Vertex) -> @location(0) vec4<f32> { return vec4<f32>(in.tint, 1.); }
  ` });
  const pipeline = await device.createRenderPipelineAsync({
    layout: "auto",
    vertex: {
      module: shader, entryPoint: "vertex", buffers: [{ arrayStride: 20, attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x2" },
        { shaderLocation: 1, offset: 8, format: "float32x3" },
      ] }],
    },
    fragment: { module: shader, entryPoint: "fragment", targets: [{ format }] },
  });
  const buffer = device.createBuffer({ size: vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const info = adapter.info;
  return {
    detail: {
      api: "WebGPU", format,
      adapter: info ? {
        vendor: info.vendor, architecture: info.architecture, device: info.device,
        description: info.description, isFallbackAdapter: info.isFallbackAdapter,
      } : null,
    },
    async draw(readAt) {
      if (errors.length) throw new Error(errors.join("; "));
      device.queue.writeBuffer(buffer, 0, vertices);
      const texture = context.getCurrentTexture();
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({ colorAttachments: [{
        view: texture.createView(), clearValue: clearColor, loadOp: "clear", storeOp: "store",
      }] });
      pass.setPipeline(pipeline);
      pass.setVertexBuffer(0, buffer);
      pass.draw(vertices.length / 5);
      pass.end();
      let readback;
      if (readAt) {
        readback = device.createBuffer({ size: 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        encoder.copyTextureToBuffer(
          { texture, origin: { x: readAt.x, y: height - 1 - readAt.y } },
          { buffer: readback, bytesPerRow: 256 },
          { width: 1, height: 1, depthOrArrayLayers: 1 },
        );
      }
      device.queue.submit([encoder.finish()]);
      if (!readback) return;
      await readback.mapAsync(GPUMapMode.READ);
      const [first, green, third, alpha] = new Uint8Array(readback.getMappedRange(), 0, 4);
      readback.unmap();
      readback.destroy();
      if (errors.length) throw new Error(errors.join("; "));
      return format.startsWith("bgra") ? [third, green, first, alpha] : [first, green, third, alpha];
    },
  };
}

function playerPixelMatches(bytes) {
  return bytes?.[0] > 230 && bytes[1] > 165 && bytes[1] < 220 && bytes[2] < 75 && bytes[3] > 240;
}

steer.addEventListener("click", (event) => {
  if (phase?.startedAt === null || !phase || phase.result) return;
  phase.playerX = phase.playerX >= 0.36 ? -0.36 : phase.playerX + 0.18;
  phase.inputs.push({ eventAtMs: event.timeStamp - phase.startedAt, trusted: event.isTrusted });
});

window.gameProbe = {
  start(api, durationMs) {
    phase = { startedAt: null, playerX: -0.18, frameTimes: [], inputs: [], result: null };
    const visibleDuring = { initialVisibility: document.visibilityState, initialFocus: document.hasFocus(),
      visibilityChanges: [], focusChanges: [] };
    const visibility = () => visibleDuring.visibilityChanges.push(document.visibilityState);
    const focus = (event) => visibleDuring.focusChanges.push(event.type);
    window.addEventListener("focus", focus);
    window.addEventListener("blur", focus);
    document.addEventListener("visibilitychange", visibility);
    const done = (result) => {
      phase.result = { ...result, visibleDuring };
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", focus);
      document.removeEventListener("visibilitychange", visibility);
    };
    const initializedAt = performance.now();
    const makeRenderer = api === "webgl" ? webgl : webgpu;
    Promise.resolve().then(makeRenderer).then((renderer) => {
      if (renderer.unavailable) { done({ status: "unverified", reason: renderer.unavailable }); return; }
      let lastFrame;
      const render = async (now) => {
        try {
          phase.startedAt ??= now;
          if (lastFrame !== undefined) phase.frameTimes.push(now - lastFrame);
          lastFrame = now;
          const elapsedMs = now - phase.startedAt;
          const final = elapsedMs >= durationMs;
          scene(elapsedMs / 1000, phase.playerX);
          const bytes = await renderer.draw(final ? pixel(phase.playerX) : null);
          for (const input of phase.inputs) if (input.inputToRenderSubmitMs === undefined) {
            input.inputToRenderSubmitMs = performance.now() - phase.startedAt - input.eventAtMs;
          }
          if (final) {
            const inputsMeasured = phase.inputs.length === 3 && phase.inputs.every((input) => input.trusted);
            const rendered = playerPixelMatches(bytes);
            done({ status: rendered && inputsMeasured ? "measured" : "unverified", detail: renderer.detail,
              reason: rendered ? (inputsMeasured ? null : "The three trusted steering inputs were not all observed") : "The final player pixel did not match the fixture",
              canvas: { width, height }, durationMs: elapsedMs, firstRenderSubmissionMs: phase.firstRenderSubmissionMs,
              pixelRgba: bytes, frameIntervalsMs: phase.frameTimes, inputs: phase.inputs });
          } else {
            phase.firstRenderSubmissionMs ??= performance.now() - initializedAt;
            requestAnimationFrame(render);
          }
        } catch (error) { done({ status: "unverified", reason: String(error), detail: renderer.detail }); }
      };
      requestAnimationFrame(render);
    }).catch((error) => done({ status: "unverified", reason: String(error) }));
  },
  read() {
    return { elapsedMs: phase?.startedAt != null ? performance.now() - phase.startedAt : null, result: phase?.result };
  },
};
