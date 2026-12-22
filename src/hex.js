// Axial hex geometry. Keys are "q,r"; direction d is opposite to (d + 3) % 6.
(() => {
  const VS = (globalThis.VoidSim ??= {});

  VS.DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

  VS.key = (q, r) => `${q},${r}`;

  VS.parse = (key) => {
    const i = key.indexOf(',');
    return { q: Number(key.slice(0, i)), r: Number(key.slice(i + 1)) };
  };

  VS.neighbor = (key, dir) => {
    const { q, r } = VS.parse(key);
    return VS.key(q + VS.DIRS[dir][0], r + VS.DIRS[dir][1]);
  };

  VS.axialDistance = (q1, r1, q2, r2) => {
    const dq = q1 - q2;
    const dr = r1 - r2;
    return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
  };

  VS.distance = (keyA, keyB) => {
    const a = VS.parse(keyA);
    const b = VS.parse(keyB);
    return VS.axialDistance(a.q, a.r, b.q, b.r);
  };

  VS.edgeKey = (keyA, keyB) => (keyA < keyB ? `${keyA}|${keyB}` : `${keyB}|${keyA}`);
})();
