export function rowsOf(patch) {
  const rows = [];
  let left = 0;
  let right = 0;
  let removed = [];
  let added = [];
  const flush = () => {
    for (let index = 0; index < Math.max(removed.length, added.length); index++) rows.push({ left: removed[index], right: added[index] });
    removed = [];
    added = [];
  };
  for (const raw of patch ? patch.split('\n') : []) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(raw.replace(/\r$/, ''));
    if (hunk) {
      flush();
      left = Number(hunk[1]);
      right = Number(hunk[2]);
      rows.push({ hunk: hunk[3] || 'Lines ' + (right || left) + ' on' });
      continue;
    }
    const text = raw.slice(1).replace(/\r$/, '');
    if (raw[0] === '-') {
      if (added.length) flush();
      removed.push({ line: left++, text });
    } else if (raw[0] === '+') added.push({ line: right++, text });
    else if (raw[0] === '\\') (added.at(-1) ?? removed.at(-1) ?? {}).noNewline = true;
    else {
      flush();
      rows.push({ same: true, left: { line: left++, text }, right: { line: right++, text } });
    }
  }
  flush();
  return rows;
}
