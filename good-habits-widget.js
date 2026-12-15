// Good Habits Home Screen widget for Scriptable.
// Run this script once in Scriptable to enter the connection code from
// Good Habits > Settings > Home Screen widget.
const endpoint = 'https://betterhabits-beta.vercel.app/api/widget';
const keyName = 'GoodHabitsWidgetConnection';

if (!config.runsInWidget) {
  const prompt = new Alert();
  prompt.title = Keychain.contains(keyName) ? 'Update Good Habits connection' : 'Connect Good Habits';
  prompt.message = 'Paste the connection code from Good Habits Settings.';
  prompt.addSecureTextField('Connection code');
  prompt.addAction('Save code');
  prompt.addCancelAction('Cancel');
  if (await prompt.present() === 0) {
    const code = prompt.textFieldValue(0).trim();
    if (code.startsWith('wh1.')) Keychain.set(keyName, code);
  }
}

const widget = new ListWidget();
widget.backgroundColor = new Color('#075d45');
widget.setPadding(15, 17, 15, 17);
widget.url = 'https://betterhabits-beta.vercel.app/';
widget.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

function line(value, size, color, bold = false) {
  const label = widget.addText(value);
  label.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  label.textColor = new Color(color);
  label.lineLimit = 1;
  return label;
}

function detail(value) {
  widget.addSpacer(7);
  line(value, 13, '#ffffff');
}

line('♥  GOOD HABITS', 13, '#f9d875', true);
widget.addSpacer(9);

try {
  if (!Keychain.contains(keyName)) throw new Error('Open this script in Scriptable to connect.');
  const request = new Request(endpoint);
  request.headers = { 'X-Widget-Token': Keychain.get(keyName) };
  request.timeoutInterval = 15;
  const data = await request.loadJSON();
  if (request.response.statusCode !== 200) {
    throw new Error(data.error || 'Open Good Habits Settings to reconnect.');
  }
  const today = new Date().toLocaleDateString('en-US');
  const current = data.day === today;
  const heart = current ? data.heart : 0;
  const water = current ? data.water.ounces : 0;
  const calories = current ? data.calories.consumed : 0;

  line(`❤️ ${heart}%  🔥 ${data.streak}d`, 22, '#ffffff', true);
  detail(`🥗 ${Math.round(calories)} / ${Math.round(data.calories.goal)} cal`);
  detail(`💧 ${Math.round(water)} / ${Math.round(data.water.goal)} oz`);
  if (config.widgetFamily !== 'small') {
    detail(`✓ ${data.tasks.remaining} tasks left`);
    for (const goal of data.goals.slice(0, config.widgetFamily === 'large' ? 2 : 1)) {
      detail(`🎯 ${goal}`);
    }
  }
  if (!current) {
    widget.addSpacer(8);
    line('Open app to refresh today', 11, '#f9d875');
  }
} catch (error) {
  widget.addSpacer(8);
  line('Connect your account', 17, '#ffffff', true);
  widget.addSpacer(8);
  const message = widget.addText(error.message || 'Try again later.');
  message.font = Font.systemFont(12);
  message.textColor = new Color('#ffffff');
  message.lineLimit = 3;
}

if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
