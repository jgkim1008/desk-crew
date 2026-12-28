// 디오라마와 캐릭터 그림을 만든다. macOS의 Chrome으로 3D 장면을 그려 webp로 저장한다. ffmpeg와 cwebp가 필요하다.
//   node art/render.mjs ship [계절 번호] [--draft 폴더]   배와 바다
//   node art/render.mjs sea [계절 번호] [--draft 폴더]    뒤에 깔리는 바다만
//   node art/render.mjs crew [--draft 폴더]              캐릭터
// 해적선이 기본이고, 거북선은 --theme turtle을 붙인다.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HERE = import.meta.dirname;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const PAGE = `<!doctype html><script type="module">
const say = (text) => fetch('/log', { method: 'POST', body: text });
try {
  const job = await (await fetch('/job')).json();
  const gl = new OffscreenCanvas(1, 1).getContext('webgl2');
  if (!gl.getExtension('EXT_color_buffer_float') || !gl.getExtension('EXT_float_blend')) throw new Error('이 기기에서는 그릴 수 없습니다.');
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, '#version 300 es\\nvoid main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(p,0,1);}'], [gl.FRAGMENT_SHADER, job.source]]) {
    const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program); if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const set = (name, ...v) => { const at = gl.getUniformLocation(program, name); if (at) v.length === 2 ? gl.uniform2f(at, ...v) : gl.uniform1i(at, v[0]); };
  for (const { name, width, height, samples, uniforms } of job.images) {
    const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, height);
    const frame = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.viewport(0, 0, width, height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.enable(gl.SCISSOR_TEST);
    set('uRes', width, height); for (const [key, value] of Object.entries(uniforms)) set(key, value);
    const pixel = new Float32Array(4);
    // 화면 처리를 오래 붙잡지 않도록 조각으로 나눠 그린다.
    for (let i = 0; i < samples; i++) for (let y = 0; y < height; y += 300) for (let x = 0; x < width; x += 480) {
      set('uFrame', i); gl.scissor(x, y, 480, 300); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(x, y, 1, 1, gl.RGBA, gl.FLOAT, pixel);
    }
    const sum = new Float32Array(width * height * 4); gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, sum);
    const out = new Uint8Array(width * height * 4);
    const tone = (v) => { v *= 0.92; v = (v * (2.51 * v * 0.62 + 0.05)) / (v * (2.43 * v * 0.62 + 0.55) + 0.14); return 255 * Math.min(1, Math.max(0, v)) ** (1 / 2.2); };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const from = ((height - 1 - y) * width + x) * 4, to = (y * width + x) * 4, a = sum[from + 3];
      if (a > 0) for (let c = 0; c < 3; c++) out[to + c] = tone(sum[from + c] / a);
      out[to + 3] = (255 * a) / samples;
    }
    await fetch('/image/' + name, { method: 'POST', body: out });
    gl.deleteTexture(texture); gl.deleteFramebuffer(frame);
  }
  await fetch('/done', { method: 'POST' });
} catch (error) { await say('오류: ' + error.message); await fetch('/done', { method: 'POST' }); }
</script>`;

/** images마다 { name, width, height, samples, uniforms }를 그려 RGBA를 돌려준다. 한 장이 끝날 때마다 onImage를 부른다. */
async function render(files, images, onImage) {
  const source = ['common', ...files].map((file) => readFileSync(join(HERE, `${file}.glsl`), 'utf8')).join('\n');
  const results = {};
  const profile = mkdtempSync(join(tmpdir(), 'desk-crew-art-'));
  await new Promise((resolve) => {
    let chrome;
    const server = createServer(async (request, response) => {
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      if (request.url === '/') response.setHeader('content-type', 'text/html');
      response.end(request.url === '/' ? PAGE : request.url === '/job' ? JSON.stringify({ source, images }) : '');
      if (request.url === '/log') console.error(body.toString());
      if (request.url.startsWith('/image/')) {
        const name = request.url.slice(7);
        results[name] = body;
        onImage?.(name, body);
      }
      if (request.url === '/done') { chrome.once('exit', resolve); chrome.kill(); server.close(); server.closeAllConnections(); }
    }).listen(0, '127.0.0.1', () => {
      chrome = spawn(CHROME, ['--headless=new', '--no-first-run', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', `--user-data-dir=${profile}`, `http://127.0.0.1:${server.address().port}/`], { stdio: 'ignore' });
    });
  });
  // Chrome의 나머지 프로세스가 폴더를 다 쓸 때까지 잠깐 기다린다.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return results;
}

/** 적게 그려 생긴 잡티를 지우고 저장한다. */
function save(bytes, width, height, target, clean = false) {
  const work = mkdtempSync(join(tmpdir(), 'desk-crew-art-'));
  writeFileSync(join(work, 'raw'), bytes);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-i', join(work, 'raw'), ...(clean ? ['-vf', 'split[a][b];[b]alphaextract[m];[a]format=gbrp,nlmeans=s=2.2:p=5:r=9[c];[c][m]alphamerge'] : []), join(work, 'a.png')]);
  if (target.endsWith('.png')) execFileSync('cp', [join(work, 'a.png'), target]);
  else execFileSync('cwebp', ['-quiet', '-q', '86', '-alpha_q', '92', '-m', '6', join(work, 'a.png'), '-o', target]);
  rmSync(work, { recursive: true });
}

/** 테마마다 배와 캐릭터를 그리는 파일, 그리고 캐릭터 이름(uWho 순서) */
const THEMES = {
  ship: { scene: ['sea', 'ship'], crew: ['crew'], cast: ['spyglass', 'quill', 'hammer', 'mop', 'lens', 'chest', 'nap'] },
  turtle: { scene: ['sea', 'turtle'], crew: ['army'], cast: ['flag', 'general', 'hammer', 'rammer', 'ledger', 'keg', 'nap', 'rower', 'oarsman', 'drummer', 'cook', 'guard', 'gunner'] },
};
const PIECES = ['body', 'head', 'lid', 'legL', 'legR', 'prop', 'arm'];
const CELL = [300, 320];

/** 조각마다 따로 그린 뒤 여백을 잘라 한 장에 모은다. 위치는 parts.js에 적는다. */
async function crew(theme, target, draft) {
  const [width, height] = CELL;
  const jobs = [];
  theme.cast.forEach((who, uWho) => PIECES.forEach((piece, uPart) => {
    // 앉아 있는 선원은 몸통에 다리와 팔이 함께 있고, 늘 눈을 감고 있다.
    if (who === 'nap' && uPart >= 2) return;
    jobs.push({ name: `${who}.${piece}`, width, height, samples: draft ? 24 : 220, uniforms: { uWho, uPart } });
  }));
  const images = await render(theme.crew, jobs);
  const cut = jobs.map(({ name }) => {
    const bytes = images[name];
    let [left, top, right, bottom] = [width, height, -1, -1];
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (bytes[(y * width + x) * 4 + 3] > 2) {
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    return { name, bytes, left, top, w: right - left + 1, h: bottom - top + 1 };
  }).filter(({ w }) => w > 0); // 도구가 없는 사람도 있다
  const sheet = 1024;
  let [x, y, row] = [0, 0, 0];
  for (const each of [...cut].sort((a, b) => b.h - a.h)) {
    if (x + each.w > sheet) { x = 0; y += row + 2; row = 0; }
    Object.assign(each, { x, y });
    x += each.w + 2;
    row = Math.max(row, each.h);
  }
  const tall = y + row;
  const out = Buffer.alloc(sheet * tall * 4);
  for (const { bytes, left, top, w, h, x: ax, y: ay } of cut) {
    for (let line = 0; line < h; line += 1) Buffer.from(bytes.buffer, bytes.byteOffset + ((top + line) * width + left) * 4, w * 4).copy(out, ((ay + line) * sheet + ax) * 4);
  }
  save(out, sheet, tall, join(target, `parts.${draft ? 'png' : 'webp'}`));
  const lines = cut.map(({ name, x: ax, y: ay, w, h, left, top }) => `  '${name}': [${[ax, ay, w, h, left, top].join(', ')}],`);
  writeFileSync(join(target, 'parts.js'), `// art/render.mjs가 만든다. 캐릭터 조각의 위치: [모음 그림 x, y, 너비, 높이, 원본 x, y]\nexport const PARTS = {\n${lines.join('\n')}\n};\n`);
}

if (process.argv[1] === import.meta.filename) {
  const [kind, ...rest] = process.argv.slice(2);
  const at = rest.indexOf('--draft');
  const draft = at >= 0 ? rest[at + 1] : undefined;
  const from = rest.indexOf('--theme');
  const id = from >= 0 ? rest[from + 1] : 'ship';
  const theme = THEMES[id];
  if (!theme) throw new Error(`모르는 테마입니다: ${id}`);
  const target = draft ?? join(HERE, '../public/scenes', id);
  mkdirSync(target, { recursive: true });
  if (kind === 'ship' || kind === 'sea') {
    const names = ['spring', 'summer', 'autumn', 'winter'];
    const only = /^[0-3]$/.test(rest[0] ?? '') ? [Number(rest[0])] : [0, 1, 2, 3];
    const [width, height, samples] = draft ? [960, 600, 14] : [1920, 1200, 48];
    const kinds = [{ prefix: 'sea-', uPart: 1, size: [960, 600] }, { prefix: '', uPart: 0, size: [width, height] }].slice(0, kind === 'sea' ? 1 : 2);
    const jobs = only.flatMap((uSeason) => kinds.map(({ prefix, uPart, size }) => ({
      name: `${prefix}${names[uSeason]}`, width: size[0], height: size[1], samples, uniforms: { uSeason, uPart },
    })));
    await render(theme.scene, jobs, (name, bytes) => {
      const { width: w, height: tall } = jobs.find((job) => job.name === name);
      save(bytes, w, tall, join(target, `${name}.${draft ? 'png' : 'webp'}`), !draft);
    });
  }
  if (kind === 'crew') await crew(theme, target, draft);
}
