// Good Habits weight and calorie widget for Scriptable.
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
widget.backgroundColor = new Color('#243f47');
widget.setPadding(15, 17, 14, 17);
widget.url = appUrl;
widget.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

function line(parent, value, size, color, bold = false) {
  const text = parent.addText(value);
  text.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  text.textColor = new Color(color);
  text.lineLimit = 1;
  return text;
}

const header = widget.addStack();
header.centerAlignContent();
try {
  header.addImage(await new Request(`${appUrl}beaty-widget-weight.png`).loadImage()).imageSize = new Size(54, 54);
} catch (error) { line(header, '🏋️❤️', 24, '#ffffff'); }
header.addSpacer(8);
const title = header.addStack();
title.layoutVertically();
line(title, 'Keep moving', 18, '#ffffff', true);
line(title, 'Beaty’s in your corner', 11, '#9ce9d7');
widget.addSpacer(8);

try {
  if (!Keychain.contains(tokenKey)) throw new Error('Run this script to connect.');
  const request = new Request(`${appUrl}api/widget`);
  request.headers = { 'X-Widget-Token': Keychain.get(tokenKey) };
  request.timeoutInterval = 15;
  const data = await request.loadJSON();
  if (request.response.statusCode !== 200) throw new Error(data.error || 'Reconnect in Settings.');
  const weight = data.weight || {};
  if (weight.current) {
    line(widget, `${weight.current} lb`, 25, '#ffffff', true);
    if (weight.target) {
      const start = Number(weight.start);
      const target = Number(weight.target);
      const progress = start && start !== target ? (start - weight.current) / (start - target) : 0;
      const percentage = Math.max(0, Math.min(100, Math.round(progress * 100)));
      line(widget, `${percentage}% toward ${target} lb`, 13, '#9ce9d7', true);
      if (config.widgetFamily === 'large') {
        widget.addSpacer(5);
        line(widget, percentage >= 100 ? 'Goal reached! Beaty is proud of you.' : `${Math.abs(weight.current - target).toFixed(1)} lb to go`, 12, '#ffffff');
      }
    } else {
      line(widget, 'Set a target in Overview', 12, '#9ce9d7');
    }
  } else {
    line(widget, 'Log a weight in Overview', 14, '#ffffff');
  }
  widget.addSpacer(8);
  const today = data.day === new Date().toLocaleDateString('en-US');
  const eaten = today ? data.calories.consumed : 0;
  const goal = data.calories.goal;
  line(widget, `🥗 ${Math.round(eaten)} / ${Math.round(goal)} cal today`, 14, '#ffffff', true);
  if (config.widgetFamily !== 'small') {
    const left = Math.round(goal - eaten);
    line(widget, today ? (left >= 0 ? `${left} calories remaining. Stay with it!` : `${Math.abs(left)} over. Tomorrow’s a fresh start.`) : 'Open the app to start today’s log.', 11, '#fbd98a');
  }
} catch (error) {
  line(widget, error.message || 'Open Good Habits to reconnect.', 12, '#ffffff');
}

if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
