import Database from 'better-sqlite3';
import { lessons, lessonsFor } from './catalog.js';

function validAnswer(t, optionId) {
  const ids = new Set(t.options.map(o => o.id));
  if (t.type !== 'order' && t.type !== 'match') return ids.has(optionId);
  const picks = optionId.split(',');
  return picks.length === ids.size && new Set(picks).size === ids.size &&
    picks.every(id => ids.has(id));
}

// The answer is language-independent. A translated receipt is a read, never another attempt.
function translated(row,language) {
  if (!row) return null;
  const {attemptId,taskId} = row;
  const correct = Boolean(row.correct);
  const lesson = lessonsFor(language).find(l => l.id === taskId.split('-')[0]);
  const task = lesson?.tasks.find(t => t.id === taskId);
  const feedback = task ? (correct ? task.successText : task.errorText) : row.feedback;
  return {attemptId,taskId,correct,feedback};
}

export function openStore(filename) {
  const db = new Database(filename, {timeout: 1500});
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS profiles (
      id INTEGER PRIMARY KEY, tokenHash TEXT NOT NULL UNIQUE
    ) STRICT;
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, lessonId TEXT NOT NULL, definition TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS attempts (
      profileId INTEGER NOT NULL REFERENCES profiles(id),
      attemptId TEXT NOT NULL,
      taskId TEXT NOT NULL REFERENCES tasks(id),
      optionId TEXT NOT NULL,
      hintUsed INTEGER NOT NULL CHECK (hintUsed IN (0,1)),
      correct INTEGER NOT NULL CHECK (correct IN (0,1)),
      feedback TEXT NOT NULL,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (profileId,attemptId)
    ) STRICT;
  `);
  // Refuse to reinterpret earlier answers when a task definition changes.
  const seed = db.prepare('INSERT OR IGNORE INTO tasks VALUES (?,?,?)');
  const task = db.prepare('SELECT lessonId,definition FROM tasks WHERE id=?');
  db.transaction(() => {
    for (const lesson of lessons) {
      for (const t of lesson.tasks) {
        const definition = JSON.stringify(t);
        seed.run(t.id, lesson.id, definition);
        const saved = task.get(t.id);
        if (saved.lessonId !== lesson.id || saved.definition !== definition) {
          throw Error('Use a new task ID or migrate the existing database: ' + t.id);
        }
      }
    }
  })();

  const create = db.prepare('INSERT OR IGNORE INTO profiles(tokenHash) VALUES(?)');
  const profile = db.prepare('SELECT id FROM profiles WHERE tokenHash=?');
  const solved = db.prepare('SELECT DISTINCT taskId FROM attempts WHERE profileId=? AND correct=1').pluck();
  const find = db.prepare('SELECT * FROM attempts WHERE profileId=? AND attemptId=?');
  const insert = db.prepare(`
    INSERT INTO attempts (profileId,attemptId,taskId,optionId,hintUsed,correct,feedback)
    VALUES (?,?,?,?,?,?,?)
  `);

  function progress(id) {
    const done = new Set(solved.all(id));
    const rows = lessons.map(lesson => {
      const remaining = lesson.tasks.filter(t => !done.has(t.id));
      return {
        lessonId:lesson.id, taskCount:lesson.tasks.length,
        correctCount:lesson.tasks.length - remaining.length,
        completed:remaining.length === 0, nextTaskId:remaining[0]?.id ?? null,
      };
    });
    return {completedLessons:rows.filter(row => row.completed).length, lessons:rows};
  }

  const attempt = db.transaction((profileId,attemptId,{taskId,optionId,hintUsed},language='ru') => {
    const previous = find.get(profileId,attemptId);
    if (previous) {
      if (previous.taskId !== taskId || previous.optionId !== optionId ||
          Boolean(previous.hintUsed) !== hintUsed) {
        return [409, {error:{code:'attempt_conflict'}}];
      }
      return [200, translated(previous,language)];
    }
    const row = task.get(taskId);
    if (!row) return [404, {error:{code:'task_not_found'}}];
    const t = JSON.parse(row.definition);
    if (!validAnswer(t,optionId)) return [422, {error:{code:'invalid_answer'}}];
    const state = progress(profileId).lessons.find(l => l.lessonId === row.lessonId);
    if (state?.nextTaskId !== taskId) return [409, {error:{code:'task_out_of_sequence'}}];
    const correct = optionId === t.correctOptionId;
    const feedback = correct ? t.successText : t.errorText;
    insert.run(profileId,attemptId,taskId,optionId,Number(hintUsed),Number(correct),feedback);
    return [201, translated({attemptId,taskId,correct,feedback},language)];
  }).immediate;

  return {
    db, progress, attempt,
    receipt:(id,attemptId,language) => translated(find.get(id,attemptId),language),
    register:hash => create.run(hash).changes === 1,
    identify:hash => profile.get(hash)?.id,
  };
}
