/** 무대의 수마다 줄에 놓을 수. 앞줄부터 적고, 그 가운데 무대가 가장 크게 나오는 것을 쓴다. */
const ROWS = { 2: [[2]], 3: [[1, 2], [3]], 4: [[2, 2], [4]] };

/** 같은 크기의 무대를 보이는 범위 안에 늘어놓는다. 무대마다 왼쪽 위의 자리와 배율을 돌려준다. */
export function arrange(count, { outline }, view) {
  if (count === 1) return [{ x: 0, y: 0, scale: 1 }];
  const [xs, ys] = [0, 1].map((axis) => outline.map((point) => point[axis]));
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const [width, height] = [Math.max(...xs) - left, Math.max(...ys) - top];
  const fits = ROWS[count].map((rows) => {
    // 엇갈려 놓는 줄은 앞뒤가 겹쳐도 가리는 곳이 적다.
    const pitch = rows.length === 1 ? 0 : rows[0] === rows[1] ? 0.94 : 0.76;
    return { rows, pitch, scale: Math.min((view.width * 0.96) / (Math.max(...rows) * width), (view.height * 0.96) / (height * (1 + pitch)), 0.85) };
  });
  const { rows, pitch, scale } = fits.reduce((best, each) => (each.scale > best.scale ? each : best));
  const first = (view.height - height * (1 + pitch) * scale) / 2;
  // 자리가 넓어도 서로 너무 멀어지지 않게 가운데로 모은다.
  const step = Math.min(view.width / Math.max(...rows), width * scale * 1.3);
  const middle = view.left + view.width / 2;
  return rows.flatMap((size, row) => Array.from({ length: size }, (_, at) => ({
    x: middle + (at - (size - 1) / 2) * step - (left + width / 2) * scale,
    y: first + (rows.length - 1 - row) * pitch * height * scale - top * scale,
    scale,
  })));
}
