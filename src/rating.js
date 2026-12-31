// Rough playing strength shown by one game's accuracy (an estimate, not an official rating).
const ACC_ELO = [[40, 300], [50, 500], [60, 750], [70, 1000], [80, 1400], [85, 1650], [90, 1950], [95, 2400], [98, 2800], [100, 3000]];
export function gameRating(acc) {
  if (acc == null) return null;
  if (acc <= ACC_ELO[0][0]) return ACC_ELO[0][1];
  for (let i = 1; i < ACC_ELO.length; i++) {
    const [a1, r1] = ACC_ELO[i];
    if (acc <= a1) { const [a0, r0] = ACC_ELO[i - 1]; return Math.round((r0 + ((acc - a0) / (a1 - a0)) * (r1 - r0)) / 25) * 25; }
  }
  return 3000;
}
