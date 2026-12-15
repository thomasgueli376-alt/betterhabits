// Create a Scriptable widget and select this script. Run it once in Scriptable
// if you have not connected another Good Habits widget on this phone.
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
widget.backgroundColor = new Color('#09614c');
widget.setPadding(8, 12, 8, 12);
widget.url = appUrl;
widget.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

function label(parent, value, size, color, bold = false) {
  const text = parent.addText(value);
  text.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  text.textColor = new Color(color);
  text.lineLimit = 1;
  return text;
}

const header = widget.addStack();
header.centerAlignContent();
try {
  const avatar = await new Request(`${appUrl}beaty-widget-finance.png`).loadImage();
  header.addImage(avatar).imageSize = new Size(32, 32);
} catch (error) { label(header, '💼❤️', 25, '#ffffff'); }
header.addSpacer(6);
const title = header.addStack();
title.layoutVertically();
label(title, 'Your buckets', 16, '#ffffff', true);
label(title, 'Beaty’s got your back', 10, '#c9f1db');
widget.addSpacer(4);

try {
  if (!Keychain.contains(tokenKey)) throw new Error('Run this script to connect.');
  const request = new Request(`${appUrl}api/widget`);
  request.headers = { 'X-Widget-Token': Keychain.get(tokenKey) };
  request.timeoutInterval = 15;
  const data = await request.loadJSON();
  if (request.response.statusCode !== 200) throw new Error(data.error || 'Reconnect in Good Habits Settings.');
  const buckets = data.buckets || [];
  if (!buckets.length) {
    label(widget, 'Set up buckets in Finance to see them here.', 12, '#ffffff');
  } else {
    const large = config.widgetFamily === 'large';
    const small = config.widgetFamily === 'small';
    const count = large ? 18 : small ? 4 : 12;
    const page = Math.max(1, Number(args.widgetParameter) || 1);
    const start = (page - 1) * count;
    const shown = buckets.slice(start, start + count);
    if (!shown.length) throw new Error('No buckets on this page. Clear Widget Parameter.');
    const columns = widget.addStack();
    const columnCount = small ? 1 : 3;
    const rows = Math.ceil(shown.length / columnCount);
    for (let index = 0; index < columnCount; index++) {
      if (index) columns.addSpacer();
      const column = columns.addStack();
      column.layoutVertically();
      column.size = new Size(small ? 122 : 94, 0);
      const part = shown.slice(index * rows, (index + 1) * rows);
      for (const bucket of part) {
        const name = bucket.name.length > 13 ? bucket.name.slice(0, 12) + '…' : bucket.name;
        label(column, name, 9, '#c9f1db');
        label(column, Number(bucket.balance).toLocaleString('en-US', { style: 'currency', currency: 'USD' }), 10, bucket.balance < 0 ? '#ffc7bf' : '#ffffff', true);
        if (large) column.addSpacer(5);
      }
    }
    if (buckets.length > start + count) label(widget, `+${buckets.length - start - count} more • page ${page + 1}`, 10, '#f7d77a');
  }
} catch (error) {
  label(widget, error.message || 'Open Good Habits to reconnect.', 12, '#ffffff');
}

if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
