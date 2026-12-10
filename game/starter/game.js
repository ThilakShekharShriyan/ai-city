// Starter stub. Replace with the real game. See /work/CONTRACT.md.
export const ACTIONS = ["left", "right", "up", "down", "fire", "restart"];
export const KEYMAP = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", " ": "fire", r: "restart" };

export function createGame({ seed = 1 } = {}) {
  let state;
  const restart = () => { state = { score: 0, over: false, t: 0 }; };
  restart();
  return {
    getState: () => structuredClone(state),
    input: () => {},
    tick: () => { if (!state.over) state.t += 1; },
    restart,
  };
}
