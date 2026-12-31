import grade1 from './content/grade1.js';
import grade2 from './content/grade2.js';
import grade3 from './content/grade3.js';
import grade4 from './content/grade4.js';

const source = [...grade1, ...grade2, ...grade3, ...grade4];
const languages = ['ru', 'kk', 'en'];

// All translations share a single task ID, set of choices and answer key.
const ids = new Set();
for (const lesson of source) {
  if (ids.has(lesson.id) || lesson.tasks.length < 3 || lesson.tasks.length > 5) {
    throw Error('Invalid lesson ' + lesson.id);
  }
  ids.add(lesson.id);
  for (const task of lesson.tasks) {
    const choices = Object.keys(task.options);
    const answer = task.correctOptionId.split(',');
    const size = task.type ? choices.length : 1;
    if (!task.id.startsWith(lesson.id + '-') || ids.has(task.id) ||
        ![undefined, 'order', 'match'].includes(task.type) ||
        (task.type === 'match' && Object.keys(task.left).length !== size) ||
        choices.length < (task.type === 'order' ? 3 : 2) ||
        new Set(answer).size !== size || answer.length !== size ||
        !answer.every(id => choices.includes(id))) {
      throw Error('Invalid task ' + task.id);
    }
    ids.add(task.id);
  }
}

function localise(index) {
  function text(values) {
    if (!Array.isArray(values) || values.length !== languages.length || !values[index]?.trim()) {
      throw Error('Missing ' + languages[index] + ' translation for ' + values);
    }
    return values[index];
  }
  function labels(entries) {
    return Object.entries(entries).map(([id, values]) => ({id, text: text(values)}));
  }
  return source.map(lesson => ({
    id: lesson.id,
    grade: lesson.grade,
    title: text(lesson.title),
    description: text(lesson.description),
    // Preserve the stored JSON field order for device-1 through device-3.
    tasks: lesson.tasks.map(task => ({
      id: task.id,
      prompt: text(task.prompt),
      options: labels(task.options),
      hint: text(task.hint),
      correctOptionId: task.correctOptionId,
      successText: text(task.successText),
      errorText: text(task.errorText),
      ...(task.type && {type: task.type}),
      ...(task.left && {left: labels(task.left)}),
    })),
  }));
}

const catalogues = new Map(languages.map((language, index) => [language, localise(index)]));
export const lessons = catalogues.get('ru');
export function lessonsFor(language) {
  return catalogues.get(language) ?? lessons;
}

function summary({id, grade, title, description, tasks}) {
  return {id, grade, title, description, taskCount: tasks.length};
}
export function overviewFor(language) {
  return lessonsFor(language).map(summary);
}
export function publicLesson(lesson) {
  const tasks = lesson.tasks.map(({id, prompt, options, hint, type, left}) => ({
    id, prompt, options, hint, ...(type && {type}), ...(left && {left}),
  }));
  return {...summary(lesson), tasks};
}
