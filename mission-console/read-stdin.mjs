const firstByteSeconds = 5;

export function readStdin(what, hint) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const timer = setTimeout(() => {
      process.stdin.destroy();
      reject(new Error('No ' + what + ' arrived on stdin within ' + firstByteSeconds + ' seconds. ' + hint));
    }, firstByteSeconds * 1000);
    process.stdin.on('data', chunk => {
      clearTimeout(timer);
      chunks.push(chunk);
    });
    process.stdin.on('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    process.stdin.on('end', () => {
      clearTimeout(timer);
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) reject(new Error('The ' + what + ' on stdin is empty. ' + hint));
      else resolve(text);
    });
  });
}
