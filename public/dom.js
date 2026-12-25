/** 요소를 만든다. 글자는 항상 텍스트로만 넣어 티켓이나 로그의 HTML이 실행되지 않게 한다. */
export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (name === 'class') element.className = value;
    else if (name in element && name !== 'list') element[name] = value;
    else element.setAttribute(name, value === true ? '' : value);
  }
  element.append(...children.flat(Infinity).filter((child) => child !== undefined && child !== null && child !== false && child !== ''));
  return element;
}

export async function api(path, body) {
  const response = await fetch(`/api/${path}`, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Autopilot': '1' },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? '요청을 처리하지 못했습니다.');
  return data;
}

let timer;
export function toast(message) {
  const box = document.getElementById('toast');
  // 다시 띄워야 열려 있는 창보다 앞에 나온다.
  box.hidePopover();
  box.showPopover();
  box.textContent = message;
  clearTimeout(timer);
  timer = setTimeout(() => box.hidePopover(), 5000);
}

/** 확인 창을 띄우고 고른 값을 돌려준다. 닫으면 undefined. */
export function ask(title, message, choices) {
  const dialog = document.getElementById('dialog');
  return new Promise((resolve) => {
    let picked;
    dialog.className = '';
    dialog.replaceChildren(
      h('h2', {}, title),
      h('p', {}, message),
      h('div', { class: 'actions' },
        choices.map((choice) => h('button', { type: 'button', class: choice.class ?? '', onclick: () => { picked = choice.value; dialog.close(); } }, choice.label)),
        h('button', { type: 'button', class: 'quiet', onclick: () => dialog.close() }, '닫기')),
    );
    dialog.addEventListener('close', () => resolve(picked), { once: true });
    dialog.showModal();
  });
}
