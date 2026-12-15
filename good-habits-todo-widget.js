// Good Habits to-do widget for Scriptable. Tap it to complete tasks in the app.
const tokenKey = 'GoodHabitsWidgetConnection';
const appUrl = 'https://betterhabits-beta.vercel.app/';

if (!config.runsInWidget && !Keychain.contains(tokenKey)) {
  const prompt = new Alert();
  prompt.title = 'Connect Good Habits';
  prompt.addSecureTextField('Code from Good Habits Settings');
  prompt.addAction('Save code');
  prompt.addCancelAction('Cancel');
  if (await prompt.present() === 0) {
    const code = prompt.textFieldValue(0).trim();
    if (code.startsWith('wh1.')) Keychain.set(tokenKey, code);
  }
}

const widget = new ListWidget();
widget.backgroundColor = new Color('#2d4b67');
widget.setPadding(14, 17, 14, 17);
widget.url = appUrl;
widget.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

function line(parent, value, size, color, bold = false) {
  const text = parent.addText(value);
  text.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  text.textColor = new Color(color);
  text.lineLimit = 1;
  return text;
}

function dueAgain(task, now) {
  if (!task.isRecurring || !task.completed) return !task.completed;
  if (task.recurrence === 'daily') {
    const doneDay = task.completedDate || new Date(Number(task.completedAt)).toLocaleDateString('en-US');
    return doneDay !== now.toLocaleDateString('en-US');
  }
  const completedAt = Number(task.completedAt);
  if (!completedAt) return false;
  let due = completedAt + ({ weekly: 604800000, biweekly: 1209600000, monthly: 2592000000 }[task.recurrence] || 604800000);
  if ((task.recurrence === 'weekly' || task.recurrence === 'biweekly') && Number.isInteger(task.resetDay)) {
    const completed = new Date(completedAt);
    const days = (task.resetDay - completed.getDay() + 7) % 7 || 7;
    due = new Date(completed.getFullYear(), completed.getMonth(), completed.getDate() + days + (task.recurrence === 'biweekly' ? 7 : 0)).getTime();
  }
  return now.getTime() >= due;
}

const header = widget.addStack();
header.centerAlignContent();
try {
  header.addImage(await new Request(`${appUrl}beaty-widget-todo.png`).loadImage()).imageSize = new Size(54, 54);
} catch (error) { line(header, '📋❤️', 24, '#ffffff'); }
header.addSpacer(8);
const title = header.addStack();
title.layoutVertically();
line(title, 'To-do with Beaty', 17, '#ffffff', true);
line(title, 'One task at a time', 11, '#c5e7fb');
widget.addSpacer(8);

try {
  if (!Keychain.contains(tokenKey)) throw new Error('Run this script to connect.');
  const request = new Request(`${appUrl}api/widget`);
  request.headers = { 'X-Widget-Token': Keychain.get(tokenKey) };
  request.timeoutInterval = 15;
  const data = await request.loadJSON();
  if (request.response.statusCode !== 200) throw new Error(data.error || 'Reconnect in Settings.');
  const now = new Date();
  const tasks = (data.tasks.items || []).filter(task => dueAgain(task, now)).sort((a, b) => Number(b.id) - Number(a.id));
  const limit = config.widgetFamily === 'large' ? 9 : config.widgetFamily === 'small' ? 2 : 4;
  if (!tasks.length) line(widget, 'All caught up! Beaty approves. ✨', 13, '#ffffff', true);
  for (const task of tasks.slice(0, limit)) {
    line(widget, `□  ${task.text}`, 13, '#ffffff');
    widget.addSpacer(config.widgetFamily === 'large' ? 7 : 4);
  }
  if (tasks.length > limit) line(widget, `+${tasks.length - limit} more waiting for you`, 11, '#c5e7fb');
  else if (tasks.length) line(widget, `${tasks.length} to go. You’ve got this!`, 11, '#c5e7fb');
} catch (error) {
  line(widget, error.message || 'Open Good Habits to reconnect.', 12, '#ffffff');
}

if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
