// Prints the CryoSchem logo (stage stack: RT → MXC, warm to cold) in the terminal. Used by the start scripts.
// 24-bit colour escape codes work in Windows Terminal / Windows 10+ consoles, macOS Terminal and Linux terminals;
// set NO_COLOR to get plain text.
const bars = [[228, 87, 46], [243, 167, 18], [108, 195, 160], [58, 141, 222], [36, 64, 142]];

const colour = !process.env.NO_COLOR;
const W = 24;
console.log('');
bars.forEach(([r, g, b], i) => {
  const w = W - i * 4, pad = (W - w) / 2, half = w / 2;
  const block = (n) => '█'.repeat(n);
  const bar = colour
    ? `\x1b[38;2;${r};${g};${b}m${block(half)}\x1b[0m│\x1b[38;2;${r};${g};${b}m${block(half)}\x1b[0m`
    : `${'#'.repeat(half)}|${'#'.repeat(half)}`;
  const text = i === 1 ? '   CryoSchem' : i === 2 ? '   fridge wiring diagrams' : '';
  console.log(`  ${' '.repeat(pad)}${bar}${' '.repeat(pad)}${colour && text ? '\x1b[1m' : ''}${text}${colour ? '\x1b[0m' : ''}`);
});
console.log('');
