// Match engine: two players, one side each. Innings, target, chase, Super Over.
export const TEAMS = [
  { id: 'RTK', name: 'Royal Tuskers', c1: '#f2b705', c2: '#10224a' },
  { id: 'CCY', name: 'Coastal Cyclones', c1: '#00a6a6', c2: '#f4f7f7' },
  { id: 'DFC', name: 'Desert Falcons', c1: '#ff7a1a', c2: '#5a1020' },
  { id: 'MNR', name: 'Monsoon Riders', c1: '#2d6cdf', c2: '#c9d3e0' },
  { id: 'HLT', name: 'Highland Tigers', c1: '#1f9d55', c2: '#111111' },
  { id: 'CRB', name: 'Crimson Blasters', c1: '#d62828', c2: '#1a1a1a' },
];

export class Match {
  constructor({ players, overs, wickets }) {
    this.players = players;           // [{ name, team, hand: 'R'|'L' }, ...]
    this.overs = overs;
    this.wickets = wickets;
    this.innings = [];
    this.super = false;
    this.done = false;
    this.result = null;
    this._newInnings(0, overs, wickets);
  }

  _newInnings(bat, overs, wickets) {
    this.cur = { bat, overs, wickets, runs: 0, wkts: 0, balls: 0, fours: 0, sixes: 0, dots: 0, extras: 0, over: [], log: [], shots: [], best: 0 };
    this.innings.push(this.cur);
  }

  get batter() { return this.players[this.cur.bat]; }
  get bowlerSide() { return this.players[1 - this.cur.bat]; }
  get target() {
    const n = this.innings.length;
    if (n % 2 === 0) return this.innings[n - 2].runs + 1;
    return null;
  }
  get need() { const t = this.target; return t === null ? null : t - this.cur.runs; }
  get ballsLeft() { return this.cur.overs * 6 - this.cur.balls; }
  get overNo() { return Math.floor(this.cur.balls / 6); }
  get oversText() { return `${Math.floor(this.cur.balls / 6)}.${this.cur.balls % 6}`; }
  get runRate() { return this.cur.balls ? (this.cur.runs * 6 / this.cur.balls) : 0; }
  get reqRate() { const n = this.need; return n === null || !this.ballsLeft ? null : n * 6 / this.ballsLeft; }

  // r: { runs, out: string|null, wide: bool, shot?: {az, runs} }. Returns events for the HUD.
  record(r) {
    const c = this.cur, ev = { overDone: false, inningsDone: false, matchDone: false };
    if (r.wide) {
      c.runs += 1; c.extras += 1; c.over.push('wd');
      c.log.push({ wide: true });
    } else {
      c.balls++;
      c.runs += r.runs;
      if (r.out) { c.wkts++; c.over.push('W'); }
      else { c.over.push(String(r.runs)); if (r.runs === 0) c.dots++; if (r.runs === 4) c.fours++; if (r.runs === 6) c.sixes++; }
      if (r.shot) c.shots.push({ az: r.shot.az, dist: r.shot.dist, runs: r.runs, out: !!r.out });
      c.log.push(r);
      if (c.balls % 6 === 0) ev.overDone = true;
    }
    const chaseWon = this.target !== null && c.runs >= this.target;
    if (c.wkts >= c.wickets || c.balls >= c.overs * 6 || chaseWon) {
      ev.inningsDone = true;
      this._endInnings(ev);
    } else if (ev.overDone) c.over = [];
    return ev;
  }

  _endInnings(ev) {
    const n = this.innings.length;
    if (n % 2 === 1) {
      // Second batter chases. In a Super Over the side that batted second bats first.
      const next = 1 - this.cur.bat;
      this._newInnings(next, this.super ? 1 : this.overs, this.super ? 2 : this.wickets);
      return;
    }
    const a = this.innings[n - 2], b = this.innings[n - 1];
    if (a.runs === b.runs) {
      if (!this.super) { this.super = true; ev.superOver = true; this._newInnings(b.bat, 1, 2); return; }
      // Tied Super Over: more boundaries in the Super Over wins.
      const ba = a.fours + a.sixes, bb = b.fours + b.sixes;
      if (ba === bb) return this._finish(ev, null, 'Match tied, even after the Super Over!');
      const w = ba > bb ? a.bat : b.bat;
      return this._finish(ev, w, `${this.players[w].name} wins on boundary count`);
    }
    const winner = a.runs > b.runs ? a.bat : b.bat;
    const margin = a.runs > b.runs
      ? `by ${a.runs - b.runs} run${a.runs - b.runs === 1 ? '' : 's'}`
      : `with ${b.overs * 6 - b.balls} ball${b.overs * 6 - b.balls === 1 ? '' : 's'} to spare`;
    this._finish(ev, winner, `${this.players[winner].name} wins ${margin}${this.super ? ' in the Super Over' : ''}`);
  }

  _finish(ev, winner, text) {
    ev.matchDone = true; this.done = true; this.result = { winner, text };
  }

  // Highest-impact innings for "player of the match"
  potm() {
    if (!this.result || this.result.winner === null) return null;
    return this.players[this.result.winner];
  }
}
