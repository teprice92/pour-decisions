// A night shaped like the ones index.html makes (newNight, mkPlayer, recordRound).
export const makeNight = (id = "night1") => ({
  id, created: 1, started: 2, sample: false, perPlayer: 1, pool: "all", turn: 1, rolls: [],
  players: [
    { id: "a", name: "Al", emoji: "🐺", color: "#ff0000", games: [{ id: "g-pong", title: "Pong" }] },
    { id: "j", name: "Jo", games: [{ id: "g-uno", title: "Uno" }] },
    { id: "s", name: "Sam", games: [{ id: "g-tet", title: "Tetris" }] },
  ],
  rounds: [
    { id: "r1", ts: 10, gameId: "g1", title: "Halo", winner: "a", drinks: [{ pid: "j", amt: 1 }, { pid: "s", amt: 1 }], bets: [] },
    { id: "r2", ts: 11, gameId: null, note: "Penalty", winner: null, drinks: [{ pid: "s", amt: 0.25 }] },
    { id: "r3", ts: 12, gameId: "g2", title: "Tekken", winner: "j", drinks: [{ pid: "a", amt: 0.5 }, { pid: "s", amt: 1 }] },
    { id: "r4", ts: 13, gameId: "g-tet", title: "Tetris", winner: null, drinks: [{ pid: "s", amt: 0.5 }] },
  ],
  pending: { gameId: "g-uno", spunBy: "j", by: "j" },
});
