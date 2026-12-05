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
  // goal (challenges, one innings): { type: 'runs'|'sixes'|'boundaries'|'survive', n }
  constructor({ players, overs, wickets, goal = null }) {
    this.goal = goal;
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
    this.cur = { bat, overs, wickets, runs: 0, wkts: 0, balls: 0, fours: 0, sixes: 0, dots: 0, extras: 0, nb: 0, batRuns: 0, faced: 0, longest: 0, perfect: 0, over: [], overs_: [], log: [], shots: [], best: 0 };
    this.innings.push(this.cur);
  }

  get batter() { return this.players[this.cur.bat]; }
  get bowlerSide() { return this.players[1 - this.cur.bat]; }
  get target() {
    if (this.goal) return this.goal.type === 'runs' ? this.goal.n : null;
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

  // r: { runs, out: string|null, wide: bool, noBall: bool, shot?: {az, runs}, six?: metres, perfect? }. Returns events for the HUD.
  record(r) {
    const c = this.cur, ev = { overDone: false, inningsDone: false, matchDone: false };
    const tally = () => {
      c.batRuns += r.runs; c.faced++;
      if (r.runs === 4) c.fours++; if (r.runs === 6) c.sixes++;
      if (r.six) c.longest = Math.max(c.longest, r.six);
      if (r.perfect) c.perfect++;
      if (r.shot) c.shots.push({ az: r.shot.az, dist: r.shot.dist, runs: r.runs, out: !!r.out });
    };
    if (r.wide) {
      c.runs += 1; c.extras += 1; c.over.push('wd');
      c.log.push({ wide: true });
    } else if (r.noBall) {
      // one extra, the ball doesn't count, runs off the bat still count, and nobody is out
      c.runs += 1 + r.runs; c.extras += 1; c.nb++; c.over.push(r.runs ? `nb${r.runs}` : 'nb');
      tally(); c.log.push({ ...r, out: null });
    } else {
      c.balls++;
      c.runs += r.runs;
      tally();
      if (r.out) { c.wkts++; c.over.push('W'); }
      else { c.over.push(String(r.runs)); if (r.runs === 0) c.dots++; }
      c.log.push(r);
      if (c.balls % 6 === 0) { ev.overDone = true; c.overs_.push(c.runs - c.overs_.reduce((a, b) => a + b, 0)); }
    }
    if (this.goal) return this._checkGoal(ev);
    const chaseWon = this.target !== null && c.runs >= this.target;
    if (c.wkts >= c.wickets || c.balls >= c.overs * 6 || chaseWon) {
      ev.inningsDone = true;
      this._endInnings(ev);
    } else if (ev.overDone) c.over = [];
    return ev;
  }

  // Challenges: one innings with a goal. Won as soon as it's reached, lost when the balls or wickets run out.
  get goalLeft() {
    const g = this.goal, c = this.cur; if (!g) return null;
    return g.type === 'runs' ? g.n - c.runs : g.type === 'sixes' ? g.n - c.sixes : g.type === 'boundaries' ? g.n - c.fours - c.sixes : c.overs * 6 - c.balls;
  }
  _checkGoal(ev) {
    const g = this.goal, c = this.cur;
    const over = c.wkts >= c.wickets || c.balls >= c.overs * 6;
    const won = g.type === 'survive' ? c.balls >= c.overs * 6 && c.wkts < c.wickets : this.goalLeft <= 0;
    if (won) { ev.inningsDone = true; this._finish(ev, c.bat, 'Challenge complete!'); }
    else if (over || (g.type === 'survive' && c.wkts >= c.wickets)) { ev.inningsDone = true; this._finish(ev, null, 'Challenge failed'); this.result.lost = true; }
    else if (ev.overDone) c.over = [];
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

  // Player of the match: the bigger impact (runs, quick scoring, sixes), the winner on a tie.
  potm() {
    if (!this.result || this.players.length < 2) return null;
    const impact = [0, 0];
    for (const inn of this.innings) {
      const sr = inn.faced ? inn.batRuns * 100 / inn.faced : 0;
      impact[inn.bat] += inn.batRuns + inn.sixes * 2 + inn.fours + Math.max(0, sr - 100) * 0.08;
    }
    let i = impact[0] === impact[1] ? this.result.winner ?? 0 : impact[0] > impact[1] ? 0 : 1;
    if (this.result.winner !== null && impact[this.result.winner] >= impact[i] * 0.8) i = this.result.winner;
    return { player: this.players[i], index: i, impact: impact[i] };
  }
}
