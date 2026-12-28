
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const morgan = require('morgan');
const OpenAI = require('openai');
const { toFile } = require('openai');

const app = express();
const PORT = process.env.PORT || 3001;

// ==========================================
// MIDDLEWARE
// ==========================================

app.use(helmet());
app.use(morgan('dev'));

const configuredFrontendOrigin = (process.env.FRONTEND_URL || '').replace(/\/+$/, '');
const allowedOrigins = new Set([
  configuredFrontendOrigin,
  'http://localhost:4200',
  'http://localhost:4201',
  'http://127.0.0.1:4200',
  'http://127.0.0.1:4201'
].filter(Boolean));

app.use(cors({
  origin: (origin, callback) => {
    callback(null, !origin || allowedOrigins.has(origin));
  },
  credentials: true
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({
  extended: true,
  limit: '10mb'
}));

// ==========================================
// RATE LIMITING
// ==========================================

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: {
    error: 'Too many requests, please try again later.'
  }
});

app.use('/api/', apiLimiter);

// ==========================================
// MULTER CONFIGURATION
// Memory storage for Vercel serverless
// ==========================================

const upload = multer({
  storage: multer.memoryStorage(),

  limits: {
    fileSize: 10 * 1024 * 1024
  },

  fileFilter: (req, file, cb) => {

    const allowedTypes = [
      'audio/webm',
      'audio/mp4',
      'audio/wav',
      'audio/mpeg',
      'audio/ogg',
      'audio/aac'
    ];

    const mediaType = file.mimetype
      .split(';', 1)[0]
      .trim()
      .toLowerCase();

    if (allowedTypes.includes(mediaType)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only audio files are allowed.'));
    }
  }
});

// ==========================================
// GROQ API CONFIGURATION
// ==========================================

const GROQ_API_KEY =
  process.env.GROQ_API_KEY ||
  process.env.GROK_API_KEY ||
  '';

const GROQ_API_BASE = 'https://api.groq.com/openai/v1';

const groq = GROQ_API_KEY
  ? new OpenAI({
      apiKey: GROQ_API_KEY,
      baseURL: GROQ_API_BASE
    })
  : null;

// ==========================================
// AUDIO TRANSCRIPTION
// ==========================================

async function transcribeAudioFile(audioFile, language) {

  if (!groq) {
    throw new Error('GROQ_API_KEY is not configured');
  }

  const filename =
    audioFile.originalname || 'recording.webm';

  // Read audio directly from memory
  const file = await toFile(
    audioFile.buffer,
    filename,
    {
      type:
        audioFile.mimetype?.split(';', 1)[0] ||
        'audio/webm'
    }
  );

  const response = await groq.audio.transcriptions.create({
    file,
    model: 'whisper-large-v3',
    language: language === 'en' ? 'en' : language,
    response_format: 'json'
  });

  return {
    text: response.text || '',
    confidence: null,
    language
  };
}

// ==========================================
// GROQ TEXT IMPROVEMENT
// ==========================================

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

// ==========================================
// VALIDATION MIDDLEWARE
// ==========================================

function validateTranscription(req, res, next) {

  if (!req.file) {
    return res.status(400).json({
      error: 'Audio file is required'
    });
  }

  if (!req.body.language) {
    return res.status(400).json({
      error: 'Language is required'
    });
  }

  next();
}

function validateImprovement(req, res, next) {

  if (
    typeof req.body.text !== 'string' ||
    !req.body.text.trim()
  ) {
    return res.status(400).json({
      error: 'Text is required'
    });
  }

  next();
}

// ==========================================
// 1. HINDI / MARATHI TRANSLITERATION
// ==========================================

app.post('/api/voice/transliterate', async (req, res) => {

  const { text, language } = req.body || {};

  if (typeof text !== 'string' || !text.trim()) {
    return res.status(400).json({
      error: 'Text is required'
    });
  }

  if (!['hi', 'mr'].includes(language)) {
    return res.status(400).json({
      error: 'Language must be Hindi or Marathi'
    });
  }

  if (!groq) {
    return res.status(500).json({
      error: 'GROQ_API_KEY is not configured on server'
    });
  }

  try {

    const languageName =
      language === 'hi' ? 'Hindi' : 'Marathi';

    const romanizedText = await improveTextWithGroq(
      text.trim(),
      `You are a precise ${languageName} transliterator.

Convert the input from Devanagari into readable Latin (English) letters.

Do not translate, summarize, correct, or rewrite the words.
Preserve the spoken language, word order, punctuation, numbers, and meaning.

Use common phonetic Roman spelling.

Examples:
Hindi "नमस्ते" becomes "namaste".
Marathi "मला भूक लागली" becomes "mala bhook lagli".

Return only the transliterated text, with no explanation or quotes.`
    );

    if (
      !romanizedText.trim() ||
      /[\u0900-\u097f]/.test(romanizedText)
    ) {
      throw new Error(
        'The model did not return Latin-script text.'
      );
    }

    return res.json({
      text: romanizedText.trim()
    });

  } catch (error) {

    console.error('Transliteration error:', error);

    return res.status(500).json({
      error: 'Hindi/Marathi transliteration failed'
    });
  }
});

// ==========================================
// 2. AUDIO TRANSCRIPTION
// ==========================================

app.post(
  '/api/voice/transcribe',
  upload.single('audio'),
  validateTranscription,
  async (req, res) => {

    try {

      const { language } = req.body;
      const audioFile = req.file;

      console.log(
        `Transcription request: ${audioFile.originalname}, ` +
        `language: ${language}, size: ${audioFile.size} bytes`
      );

      const transcription = await transcribeAudioFile(
        audioFile,
        language
      );

      return res.json(transcription);

    } catch (error) {

      console.error('Transcription error:', error);

      return res.status(500).json({
        error: 'Transcription failed'
      });
    }
  }
);

// ==========================================
// 3. TEXT IMPROVEMENT
// ==========================================

app.post(
  '/api/voice/improve',
  validateImprovement,
  async (req, res) => {

    try {

      const {
        text,
        tone,
        language,
        customInstructions
      } = req.body;

      if (!groq) {
        return res.status(500).json({
          error: 'GROQ_API_KEY is not configured on server'
        });
      }

      const systemPrompt = `
You are an expert writing assistant.

Tone: ${tone}
Language: ${language}

${
  customInstructions
    ? `Custom Instructions: ${customInstructions}`
    : ''
}

Guidelines:
- Correct grammar and spelling.
- Add proper punctuation.
- Improve sentence structure and flow.
- Remove unnecessary filler words when appropriate.
- Preserve the original meaning and intent.
- Do not invent new information.
- Support multilingual content.
- Return ONLY the improved text.
- Do not provide explanations.
`;

      const improvedText = await improveTextWithGroq(
        text,
        systemPrompt
      );

      return res.json({
        original: text,
        improved: improvedText,
        tone,
        language
      });

    } catch (error) {

      console.error(
        'Improvement error:',
        error.response?.data || error.message
      );

      return res.status(500).json({
        error: 'Text improvement failed'
      });
    }
  }
);

// ==========================================
// 4. COMBINED TRANSCRIPTION + IMPROVEMENT
// ==========================================

app.post(
  '/api/voice/process',
  upload.single('audio'),
  validateTranscription,
  async (req, res) => {

    try {

      const {
        tone,
        language,
        customInstructions
      } = req.body;

      const audioFile = req.file;

      console.log(
        `Processing request: ${audioFile.originalname}, ` +
        `tone: ${tone}, language: ${language}`
      );

      // Step 1: Transcribe audio
      const transcription = await transcribeAudioFile(
        audioFile,
        language
      );

      let improvedText = transcription.text;

      // Step 2: Improve transcription
      if (groq) {

        const systemPrompt = `
You are an expert writing assistant.

Improve the following text.

Tone: ${tone || 'Professional'}
Language: ${language}

${
  customInstructions
    ? `Custom Instructions: ${customInstructions}`
    : ''
}

Guidelines:
- Correct grammar and spelling.
- Add proper punctuation.
- Improve sentence structure and flow.
- Remove unnecessary filler words.
- Preserve original meaning.
- Do not invent information.
- Return ONLY the improved text.
`;

        try {

          improvedText = await improveTextWithGroq(
            transcription.text,
            systemPrompt
          );

        } catch (grokError) {

          console.error(
            'Groq improvement error:',
            grokError.message
          );
        }
      }

      return res.json({
        transcription,

        improvement: {
          original: transcription.text,
          improved: improvedText,
          tone,
          language
        }
      });

    } catch (error) {

      console.error('Process error:', error);

      return res.status(500).json({
        error: 'Processing failed'
      });
    }
  }
);

// ==========================================
// 5. HEALTH CHECK
// ==========================================

app.get('/api/health', (req, res) => {

  return res.status(200).json({
    status: 'ok',
    message: 'WisperFlowPaper API is running',
    timestamp: new Date().toISOString()
  });
});

// ==========================================
// MULTER ERROR HANDLING
// ==========================================

app.use((err, req, res, next) => {

  console.error('Server error:', err);

  if (err instanceof multer.MulterError) {

    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({
        error: 'File too large. Maximum size is 10MB.'
      });
    }

    return res.status(400).json({
      error: err.message
    });
  }

  if (err) {
    return res.status(400).json({
      error: err.message || 'Invalid request'
    });
  }

  next();
});

// ==========================================
// LOCAL DEVELOPMENT
// ==========================================

if (require.main === module) {

  app.listen(PORT, () => {

    console.log(
      `WisperFlowPaper server running on port ${PORT}`
    );

    console.log(
      `Environment: ${process.env.NODE_ENV || 'development'}`
    );

  });

}

// ==========================================
// VERCEL EXPORT
// ==========================================

module.exports = app;
