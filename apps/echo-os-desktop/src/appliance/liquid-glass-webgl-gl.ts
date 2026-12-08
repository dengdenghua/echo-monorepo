import {
  BLUR_FRAGMENT_SHADER,
  FRAGMENT_SHADER,
  VERTEX_SHADER,
} from "./liquid-glass-webgl-shaders";

export type LiquidProgram = Readonly<{
  program: WebGLProgram;
  position: number;
  resolution: WebGLUniformLocation;
  textureSize: WebGLUniformLocation;
  pointer: WebGLUniformLocation;
  time: WebGLUniformLocation;
  motion: WebGLUniformLocation;
  intensity: WebGLUniformLocation;
  ior: WebGLUniformLocation;
  thickness: WebGLUniformLocation;
  roughness: WebGLUniformLocation;
  dispersion: WebGLUniformLocation;
  absorption: WebGLUniformLocation;
  softMaterial: WebGLUniformLocation;
  opacity: WebGLUniformLocation;
  colourSaturation: WebGLUniformLocation;
  tint: WebGLUniformLocation;
  lensCount: WebGLUniformLocation;
  lenses: WebGLUniformLocation;
  lensParams: WebGLUniformLocation;
  wallpaper: WebGLUniformLocation;
}>;

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Unable to create Liquid Glass shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) || "Unknown shader error";
    gl.deleteShader(shader);
    throw new Error(message);
  }
  return shader;
}

export function createProgram(gl: WebGL2RenderingContext): LiquidProgram {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!program) throw new Error("Unable to create Liquid Glass program");
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program) || "Unknown link error";
    gl.deleteProgram(program);
    throw new Error(message);
  }

  const uniform = (name: string) => {
    const location = gl.getUniformLocation(program, name);
    if (!location) throw new Error(`Missing Liquid Glass uniform: ${name}`);
    return location;
  };

  return {
    program,
    position: gl.getAttribLocation(program, "a_position"),
    resolution: uniform("u_resolution"),
    textureSize: uniform("u_textureSize"),
    pointer: uniform("u_pointer"),
    time: uniform("u_time"),
    motion: uniform("u_motion"),
    intensity: uniform("u_intensity"),
    ior: uniform("u_ior"),
    thickness: uniform("u_thickness"),
    roughness: uniform("u_roughness"),
    dispersion: uniform("u_dispersion"),
    absorption: uniform("u_absorption"),
    softMaterial: uniform("u_softMaterial"),
    opacity: uniform("u_opacity"),
    colourSaturation: uniform("u_colourSaturation"),
    tint: uniform("u_tint"),
    lensCount: uniform("u_lensCount"),
    lenses: uniform("u_lenses[0]"),
    lensParams: uniform("u_lensParams[0]"),
    wallpaper: uniform("u_wallpaper"),
  };
}

/** Highest mip level the frost path can reach (lod is clamped to 6.0). */
const MAX_FROST_LOD = 6;

export type BlurProgram = Readonly<{
  program: WebGLProgram;
  position: number;
  source: WebGLUniformLocation;
  targetSize: WebGLUniformLocation;
  direction: WebGLUniformLocation;
}>;

export function createBlurProgram(gl: WebGL2RenderingContext): BlurProgram {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, BLUR_FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!program) throw new Error("Unable to create Liquid Glass blur program");
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`Liquid Glass blur link failed: ${log ?? "unknown"}`);
  }

  const uniform = (name: string) => {
    const location = gl.getUniformLocation(program, name);
    if (!location)
      throw new Error(`Missing Liquid Glass blur uniform: ${name}`);
    return location;
  };

  return {
    program,
    position: gl.getAttribLocation(program, "a_position"),
    source: uniform("u_source"),
    targetSize: uniform("u_targetSize"),
    direction: uniform("u_direction"),
  };
}

function createScratchTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture)
    throw new Error("Unable to create Liquid Glass scratch texture");
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return texture;
}

/**
 * Replace the box-filtered mip chain with a Gaussian one.
 *
 * Each level is built from the previous level with two separable passes, then
 * copied into the wallpaper's mip level. Scratch textures keep the source and
 * destination distinct, because sampling and rendering the same texture is
 * undefined even across different levels.
 *
 * Returns false when the GPU cannot render to the scratch attachment, in which
 * case the caller keeps the box-filtered chain that generateMipmap produced.
 */
export function buildGaussianMipChain(
  gl: WebGL2RenderingContext,
  wallpaper: WebGLTexture,
  baseWidth: number,
  baseHeight: number,
  blur: BlurProgram,
  positionBuffer: WebGLBuffer,
  image: HTMLImageElement,
): boolean {
  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) return false;

  // Level 0 lives in its own texture so the chain never samples the wallpaper
  // it is writing into.
  const source = createScratchTexture(gl);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

  const horizontal = createScratchTexture(gl);
  const vertical = createScratchTexture(gl);
  let previous = source;
  let ok = true;

  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.useProgram(blur.program);
  gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
  gl.enableVertexAttribArray(blur.position);
  gl.vertexAttribPointer(blur.position, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1i(blur.source, 0);
  gl.activeTexture(gl.TEXTURE0);

  const pass = (
    from: WebGLTexture,
    into: WebGLTexture,
    width: number,
    height: number,
    directionX: number,
    directionY: number,
  ): boolean => {
    gl.bindTexture(gl.TEXTURE_2D, into);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      width,
      height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    );
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      into,
      0,
    );
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      return false;
    }
    gl.bindTexture(gl.TEXTURE_2D, from);
    gl.viewport(0, 0, width, height);
    gl.uniform2f(blur.targetSize, width, height);
    gl.uniform2f(blur.direction, directionX, directionY);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  };

  for (let level = 1; level <= MAX_FROST_LOD; level += 1) {
    const width = Math.max(1, baseWidth >> level);
    const height = Math.max(1, baseHeight >> level);
    if (!pass(previous, horizontal, width, height, 1, 0)) {
      ok = false;
      break;
    }
    if (!pass(horizontal, vertical, width, height, 0, 1)) {
      ok = false;
      break;
    }
    // The framebuffer still points at `vertical`, so this copies the finished
    // level straight into the wallpaper's chain.
    gl.bindTexture(gl.TEXTURE_2D, wallpaper);
    gl.copyTexImage2D(gl.TEXTURE_2D, level, gl.RGBA, 0, 0, width, height, 0);
    previous = vertical;
    if (width === 1 && height === 1) break;
  }

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(framebuffer);
  gl.deleteTexture(source);
  gl.deleteTexture(horizontal);
  gl.deleteTexture(vertical);
  return ok;
}

export function createWallpaperTexture(
  gl: WebGL2RenderingContext,
  image: HTMLImageElement,
): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) throw new Error("Unable to create Liquid Glass texture");
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(
    gl.TEXTURE_2D,
    gl.TEXTURE_MIN_FILTER,
    gl.LINEAR_MIPMAP_LINEAR,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.generateMipmap(gl.TEXTURE_2D);
  return texture;
}
