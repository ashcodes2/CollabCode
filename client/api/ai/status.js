export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const openrouterKey = (process.env.OPENROUTER_API_KEY || '').trim();
  const groqKey = (process.env.GROQ_API_KEY || '').trim();
  res.status(200).json({
    available: Boolean(openrouterKey || groqKey),
    agent: true,
    name: 'CollabCode AI',
  });
}
