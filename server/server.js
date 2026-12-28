require('dotenv').config();
const express = require('express');
const cors = require('cors');
// const multer = require('multer');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const morgan = require('morgan');
const axios = require('axios');
const FormData = require('form-data');
const OpenAI = require('openai');
const { toFile } = require('openai');
// const path = require('path');
// const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3001;

// Ensure upload directory exists
// const UPLOAD_DIR = path.join(__dirname, 'uploads');
// if (!fs.existsSync(UPLOAD_DIR)) {
//   fs.mkdirSync(UPLOAD_DIR, { recursive: true });
// }

// Middleware
app.use(helmet());
app.use(morgan('dev'));
app.use(cors({
  origin: process.env.FRONTEND_URL || '*',
  credentials: true
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Rate limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: { error: 'Too many requests, please try again later.' }
});

app.use('/api/', apiLimiter);

// Configure multer for audio uploads
// const upload = multer({
//   dest: UPLOAD_DIR,
//   limits: {
//     fileSize: 10 * 1024 * 1024,
//   },
//   fileFilter: (req, file, cb) => {
//     const allowedTypes = ['audio/webm', 'audio/mp4', 'audio/wav', 'audio/mpeg', 'audio/ogg', 'audio/aac'];
//     const mediaType = file.mimetype.split(';', 1)[0].trim().toLowerCase();
//     if (allowedTypes.includes(mediaType)) {
//       cb(null, true);
//     } else {
//       cb(new Error('Invalid file type. Only audio files are allowed.'));
//     }
//   }
// });

// Grok API configuration
const GROQ_API_KEY = process.env.GROQ_API_KEY || process.env.GROK_API_KEY || '';
const GROQ_API_BASE = 'https://api.groq.com/openai/v1';
const groq = GROQ_API_KEY
  ? new OpenAI({ apiKey: GROQ_API_KEY, baseURL: GROQ_API_BASE })
  : null;

async function transcribeAudioFile(audioFile, language) {
  if (!groq) {
    throw new Error('GROQ_API_KEY is not configured');
  }

  const filename = audioFile.originalname || 'recording.webm';
  const file = await toFile(
    fs.createReadStream(audioFile.path),
    filename,
    { type: audioFile.mimetype?.split(';', 1)[0] || 'audio/webm' }
  );

  const response = await groq.audio.transcriptions.create({
    file,
    model: 'whisper-large-v3',
    language: language === 'en' ? 'en' : language,
    response_format: 'json'
  });

  return {
    text: response.text || '',
    confidence: 0.95,
    language
  };
}

async function improveTextWithGroq(text, instructions) {
  if (!groq) {
    throw new Error('GROQ_API_KEY is not configured');
  }

  const response = await groq.responses.create({
    model: 'openai/gpt-oss-20b',
    instructions,
    input: text
  });

  return response.output_text || text;
}

// Validation middleware
function validateTranscription(req, res, next) {
  if (!req.file && !req.body.audio) {
    return res.status(400).json({ error: 'Audio file is required' });
  }
  if (!req.body.language) {
    return res.status(400).json({ error: 'Language is required' });
  }
  next();
}

function validateImprovement(req, res, next) {
  if (!req.body.text) {
    return res.status(400).json({ error: 'Text is required' });
  }
  next();
}

// POST /api/voice/transliterate - Write Hindi/Marathi speech using Latin letters
app.post('/api/voice/transliterate', async (req, res) => {
  const { text, language } = req.body || {};
  if (typeof text !== 'string' || !text.trim()) {
    return res.status(400).json({ error: 'Text is required' });
  }
  if (!['hi', 'mr'].includes(language)) {
    return res.status(400).json({ error: 'Language must be Hindi or Marathi' });
  }
  if (!groq) {
    return res.status(500).json({ error: 'GROQ_API_KEY is not configured on server' });
  }

  try {
    const languageName = language === 'hi' ? 'Hindi' : 'Marathi';
    const romanizedText = await improveTextWithGroq(text.trim(), `You are a precise ${languageName} transliterator.
Convert the input from Devanagari into readable Latin (English) letters.
Do not translate, summarize, correct, or rewrite the words. Preserve the spoken language, word order, punctuation, numbers, and meaning.
Use common phonetic Roman spelling. For example: Hindi "नमस्ते" becomes "namaste"; Marathi "मला भूक लागली" becomes "mala bhook lagli".
Return only the transliterated text, with no explanation or quotes.`);

    if (!romanizedText.trim() || /[\u0900-\u097f]/.test(romanizedText)) {
      throw new Error('The model did not return Latin-script text.');
    }
    return res.json({ text: romanizedText.trim() });
  } catch (error) {
    console.error('Transliteration error:', error);
    return res.status(500).json({ error: 'Hindi/Marathi transliteration failed' });
  }
});

// POST /api/voice/transcribe - Transcribe audio to text
app.post('/api/voice/transcribe', upload.single('audio'), validateTranscription, async (req, res) => {
  try {
    const { language } = req.body;
    const audioFile = req.file;

    if (!audioFile) {
      return res.status(400).json({ error: 'No audio file provided' });
    }

    console.log(`Transcription request: ${audioFile.originalname}, language: ${language}, size: ${audioFile.size} bytes`);

    const transcription = await transcribeAudioFile(audioFile, language);
    if (fs.existsSync(audioFile.path)) {
      fs.unlinkSync(audioFile.path);
    }
    res.json(transcription);
  } catch (error) {
    console.error('Transcription error:', error);
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    res.status(500).json({ error: 'Transcription failed' });
  }
});

// POST /api/voice/improve - Improve text using Grok AI
app.post('/api/voice/improve', validateImprovement, async (req, res) => {
  try {
    const { text, tone, language, customInstructions } = req.body;

    if (!groq) {
      return res.status(500).json({ error: 'GROQ_API_KEY is not configured on server' });
    }

    const systemPrompt = `You are an expert writing assistant. Your task is to improve the given text according to the specified parameters:

Tone: ${tone}
Language: ${language}
${customInstructions ? `Custom Instructions: ${customInstructions}` : ''}

Guidelines:
- Correct grammar and spelling
- Add proper punctuation
- Improve sentence structure and flow
- Remove unnecessary filler words when appropriate
- Preserve the original meaning and intent
- Do not invent new information
- Support multilingual content
- Return ONLY the improved text, no explanations or preamble`;

    try {
      const improvedText = await improveTextWithGroq(text, systemPrompt);

      res.json({
        original: text,
        improved: improvedText,
        tone: tone,
        language: language
      });
    } catch (grokError) {
      console.error('Grok API error:', grokError.response?.data || grokError.message);
      res.json({
        original: text,
        improved: text,
        tone: tone,
        language: language
      });
    }
  } catch (error) {
    console.error('Improvement error:', error);
    res.status(500).json({ error: 'Text improvement failed' });
  }
});

// POST /api/voice/process - Combined transcription and improvement
app.post('/api/voice/process', upload.single('audio'), async (req, res) => {
  try {
    const { tone, language, customInstructions } = req.body;
    const audioFile = req.file;

    if (!audioFile) {
      return res.status(400).json({ error: 'No audio file provided' });
    }

    console.log(`Processing request: ${audioFile.originalname}, tone: ${tone}, language: ${language}`);

    const transcription = await transcribeAudioFile(audioFile, language);

    if (groq) {
      const systemPrompt = `You are an expert writing assistant. Improve the following text:

Tone: ${tone}
Language: ${language}
${customInstructions ? `Custom Instructions: ${customInstructions}` : ''}

Guidelines:
- Correct grammar and spelling
- Add proper punctuation
- Improve sentence structure and flow
- Remove unnecessary filler words
- Preserve original meaning
- Do not invent information
- Return ONLY the improved text`;

      try {
        const improvedText = await improveTextWithGroq(transcription.text, systemPrompt);

        if (fs.existsSync(audioFile.path)) {
          fs.unlinkSync(audioFile.path);
        }

        res.json({
          transcription: transcription,
          improvement: {
            original: transcription.text,
            improved: improvedText,
            tone: tone,
            language: language
          }
        });
        return;
      } catch (grokError) {
        console.error('Grok API error:', grokError.message);
      }
    }

    if (fs.existsSync(audioFile.path)) {
      fs.unlinkSync(audioFile.path);
    }

    res.json({
      transcription: transcription,
      improvement: {
        original: transcription.text,
        improved: transcription.text,
        tone: tone,
        language: language
      }
    });
  } catch (error) {
    console.error('Process error:', error);
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    res.status(500).json({ error: 'Processing failed' });
  }
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Error handling middleware
// app.use((err, req, res, next) => {
//   console.error('Server error:', err);
//   if (err instanceof multer.MulterError) {
//     if (err.code === 'LIMIT_FILE_SIZE') {
//       return res.status(400).json({ error: 'File too large. Maximum size is 10MB.' });
//     }
//     return res.status(400).json({ error: err.message });
//   }
//   res.status(500).json({ error: 'Internal server error' });
// });

app.listen(PORT, () => {
  console.log(`WisperFlowPaper server running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
});

module.exports = app;