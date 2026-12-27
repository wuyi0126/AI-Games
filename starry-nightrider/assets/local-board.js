// The Pages copy keeps completed rides in this browser, without a player ID.
const key = 'ai-games:starry-nightrider:scores:v1';
const limit = 25;
const valid = n => Number.isSafeInteger(n) && n > 0;
const ranked = scores => scores.sort((a, b) => b - a).slice(0, limit);

export function createLocalBoard({ onAgain, onResume, onTop }) {
  const byId = id => document.getElementById(id);
  const board = byId('board');
  let scores = [];
  let temporary = false;
  let finishing = false;
  let rideBest = 0;

  function load() {
    if (temporary) return;
    let raw;
    try {
      raw = localStorage.getItem(key);
    } catch {
      // Never overwrite an unreadable history, even if writes still work.
      temporary = true;
      return;
    }
    try {
      const data = JSON.parse(raw);
      scores = Array.isArray(data) ? ranked(data.filter(valid)) : [];
    } catch {
      scores = [];
    }
  }

  function finish(score) {
    if (!valid(score) || score <= rideBest) return;
    // Continue riding keeps the current ride. Only start() begins another one.
    const previous = scores.indexOf(rideBest);
    if (previous >= 0) scores.splice(previous, 1);
    rideBest = score;
    scores = ranked([score, ...scores]);
    if (temporary || !scores.includes(score)) return;
    try {
      localStorage.setItem(key, JSON.stringify(scores));
    } catch {
      temporary = true;
    }
  }

  function render() {
    const list = byId('board-list');
    list.textContent = '';
    const current = finishing ? scores.indexOf(rideBest) : -1;
    scores.forEach((score, index) => {
      const row = document.createElement('li');
      row.className = index === current ? 'row-link me' : 'row-link';
      const rank = document.createElement('span');
      rank.className = 'rank';
      rank.textContent = String(index + 1);
      const points = document.createElement('span');
      points.className = 'pts';
      points.textContent = score.toLocaleString();
      row.append(rank, points);
      list.appendChild(row);
    });
    byId('board-empty').classList.toggle('hidden', scores.length > 0);
    byId('board-count').textContent = scores.length ? `Top ${limit} · One score per ride` : '';
    byId('board-msg').textContent = temporary
      ? 'This page only. New scores will be lost on reload.'
      : 'Scores stay in this browser.';
    onTop(scores[0] ?? 0);
  }

  function close() {
    board.classList.add('hidden');
  }
  byId('board-again').addEventListener('click', () => {
    close();
    onAgain();
  });
  byId('board-back').addEventListener('click', () => {
    close();
    if (finishing) onResume();
  });
  board.addEventListener('click', event => {
    if (!finishing && event.target === board) close();
  });

  load();
  onTop(scores[0] ?? 0);
  return {
    get open() { return !board.classList.contains('hidden'); },
    start() { rideBest = 0; },
    show(mode, value = 0) {
      finishing = mode === 'finish';
      const score = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
      load();
      if (finishing) finish(score);
      byId('board-score').textContent = valid(score) ? score.toLocaleString() : '0';
      byId('board-title').textContent = finishing ? 'Ride complete' : 'Local scores';
      byId('board-back').textContent = finishing ? 'Continue riding' : 'Close';
      board.classList.toggle('finish', finishing);
      board.classList.remove('hidden');
      render();
    },
    close,
  };
}
