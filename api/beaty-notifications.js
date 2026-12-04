export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(503).json({ enabled: false, error: 'Beaty reminders are currently disabled.' });
}
