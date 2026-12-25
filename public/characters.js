import { api, h, toast } from './dom.js';
import { portrait, ROLES } from './diorama.js';

const SIZE = 512;

/** 투명 여백을 잘라내고 발이 바닥에 닿도록 정사각형에 다시 그린다. */
async function normalize(file) {
  const bitmap = await createImageBitmap(file);
  const source = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = source.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
  let [left, top, right, bottom, clear] = [bitmap.width, bitmap.height, -1, -1, 0];
  for (let y = 0; y < bitmap.height; y += 1) {
    for (let x = 0; x < bitmap.width; x += 1) {
      if (data[(y * bitmap.width + x) * 4 + 3] < 16) { clear += 1; continue; }
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) throw new Error('그림이 모두 투명합니다.');
  const width = right - left + 1;
  const height = bottom - top + 1;
  // 기본 캐릭터 시트와 같은 비율로 발밑 여백을 둔다.
  const feet = SIZE * 0.945;
  const ratio = Math.min((SIZE * 0.92) / width, (SIZE * 0.88) / height);
  const output = new OffscreenCanvas(SIZE, SIZE);
  const pen = output.getContext('2d');
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(source, left, top, width, height, (SIZE - width * ratio) / 2, feet - height * ratio, width * ratio, height * ratio);
  return { blob: await output.convertToBlob({ type: 'image/png' }), opaque: clear / (bitmap.width * bitmap.height) < 0.02 };
}

async function asSheet(file) {
  const bitmap = await createImageBitmap(file);
  if (bitmap.width !== bitmap.height) throw new Error('2×2 시트는 가로와 세로가 같아야 합니다.');
  const output = new OffscreenCanvas(SIZE, SIZE);
  output.getContext('2d').drawImage(bitmap, 0, 0, SIZE, SIZE);
  return { blob: await output.convertToBlob({ type: 'image/png' }), opaque: false };
}

async function base64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return btoa(text);
}

export function openCharacters(current, onChange) {
  const dialog = document.getElementById('dialog');
  dialog.className = 'wide';
  const draw = (custom) => {
    const upload = async (role, file, sheet) => {
      if (!file) return;
      try {
        const { blob, opaque } = sheet ? await asSheet(file) : await normalize(file);
        const next = await api(`characters/${role}`, { png: await base64(blob), mode: sheet ? 'sheet' : 'single' });
        onChange(next);
        draw(next);
        toast(opaque ? '배경이 투명하지 않은 그림입니다. 네모난 배경이 함께 보일 수 있습니다.' : `${ROLES[role].name} 캐릭터를 바꿨습니다.`);
      } catch (error) {
        toast(error.message);
      }
    };
    dialog.replaceChildren(
      h('h2', {}, '캐릭터 바꾸기'),
      h('p', {}, '배경이 투명한 PNG 한 장이면 됩니다. 크기와 발 위치는 자동으로 맞춥니다. 올린 그림은 통째로 걷고 움직이며, 도구를 따로 휘두르는 동작은 기본 캐릭터에만 있습니다.'),
      h('div', { class: 'cast' }, Object.entries(ROLES).map(([role, seat]) => {
        const own = custom[role];
        const picker = (label, sheet) => h('label', { class: 'button' }, label,
          h('input', { type: 'file', accept: 'image/png,image/webp', class: 'visually-hidden', onchange: (event) => upload(role, event.target.files[0], sheet) }));
        return h('div', { class: 'cast-item' }, portrait(role), h('strong', {}, seat.name), h('span', { class: 'muted' }, seat.job), picker('그림 고르기', false), picker('2×2 동작 시트', true),
          own && h('button', { type: 'button', class: 'quiet', onclick: async () => {
            const next = await api(`characters/${role}/reset`, {});
            onChange(next);
            draw(next);
          } }, '기본으로'));
      })),
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => dialog.close() }, '닫기')),
    );
  };
  draw(current);
  dialog.showModal();
}
