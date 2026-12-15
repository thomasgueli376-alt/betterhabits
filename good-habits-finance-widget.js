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
widget.backgroundColor = new Color('#0b5947');
widget.setPadding(14, 16, 13, 16);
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
  header.addImage(avatar).imageSize = new Size(50, 50);
} catch (error) { label(header, '💼❤️', 25, '#ffffff'); }
header.addSpacer(9);
const title = header.addStack();
title.layoutVertically();
label(title, 'Your buckets', 18, '#ffffff', true);
label(title, 'Beaty has the books 📒', 11, '#f8d67c');
widget.addSpacer(6);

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
    const count = large ? 16 : config.widgetFamily === 'small' ? 2 : 6;
    const page = Math.max(1, Number(args.widgetParameter) || 1);
    const start = (page - 1) * count;
    const shown = buckets.slice(start, start + count);
    if (!shown.length) throw new Error('No buckets on this page. Clear Widget Parameter.');
    const columns = widget.addStack();
    const midpoint = Math.ceil(shown.length / 2);
    for (const part of [shown.slice(0, midpoint), shown.slice(midpoint)]) {
      const column = columns.addStack();
      column.layoutVertically();
      for (const bucket of part) {
        const name = bucket.name.length > 15 ? bucket.name.slice(0, 14) + '…' : bucket.name;
        label(column, `${bucket.investment ? '◆ ' : ''}${name}`, 11, '#ddf6eb');
        label(column, Number(bucket.balance).toLocaleString('en-US', { style: 'currency', currency: 'USD' }), 13, bucket.balance < 0 ? '#ffc7bf' : '#ffffff', true);
        column.addSpacer(large ? 5 : 2);
      }
      columns.addSpacer(large ? 15 : 8);
    }
    if (buckets.length > start + count) label(widget, `Page ${page} • ${buckets.length - start - count} more buckets`, 10, '#f8d67c');
    else if (large) label(widget, 'Every dollar has a job. You’ve got this.', 11, '#f8d67c');
  }
} catch (error) {
  label(widget, error.message || 'Open Good Habits to reconnect.', 12, '#ffffff');
}

if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
