
import express from "express";
import cors from "cors";
import multer from "multer";
import rateLimit from "express-rate-limit";

const app = express();
const PORT = process.env.PORT || 10000;

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN;

app.use(cors({
  origin: FRONTEND_ORIGIN,
  methods: ["GET", "POST"]
}));

app.get("/", (req, res) => {
  res.json({
    service: "MP Smart Grievance Photo AI",
    status: "running"
  });
});

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1
  },
  fileFilter: (req, file, cb) => {
    const allowed = [
      "image/jpeg",
      "image/png",
      "image/webp"
    ];

    if (!allowed.includes(file.mimetype)) {
      return cb(new Error("Only JPG, PNG and WEBP images are allowed."));
    }

    cb(null, true);
  }
});

function verifyImage(buffer, mime) {
  if (mime === "image/jpeg") {
    return buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff;
  }

  if (mime === "image/png") {
    return buffer.subarray(0, 8).equals(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
    );
  }

  if (mime === "image/webp") {
    return buffer.toString("ascii", 0, 4) === "RIFF" &&
      buffer.toString("ascii", 8, 12) === "WEBP";
  }

  return false;
}

app.post(
  "/api/analyze-photo",
  limiter,
  upload.single("photo"),
  async (req, res) => {
    try {
      if (!OPENAI_API_KEY) {
        return res.status(503).json({
          error: "AI service is not configured."
        });
      }

      if (!req.file) {
        return res.status(400).json({
          error: "Please upload a photo."
        });
      }

      if (!verifyImage(req.file.buffer, req.file.mimetype)) {
        return res.status(400).json({
          error: "Invalid image file."
        });
      }

      const imageData =
        `data:${req.file.mimetype};base64,` +
        req.file.buffer.toString("base64");

      const prompt = `
You are an assistant for an MP public grievance
analytics prototype.

Analyze only visible public infrastructure issues.

Return your response in simple Hindi.

Include:
1. दिखाई देने वाली संभावित समस्या
2. संभावित संबंधित विभाग
3. प्राथमिकता: Low, Medium or High
4. सुझाई गई कार्रवाई
5. अधिकारी को मौके पर क्या जाँचना चाहिए

Do not identify people.
Do not guess private information.
Do not claim that the complaint is genuine.
Clearly mention uncertainty.
This is preliminary guidance and requires human verification.
`;

      const response = await fetch(
        "https://api.openai.com/v1/responses",
        {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${OPENAI_API_KEY}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            model: OPENAI_MODEL,
            input: [{
              role: "user",
              content: [
                {
                  type: "input_text",
                  text: prompt
                },
                {
                  type: "input_image",
                  image_url: imageData,
                  detail: "high"
                }
              ]
            }]
          })
        }
      );

      const data = await response.json();

      if (!response.ok) {
        console.error("AI provider error:", data.error?.message || response.status);

        return res.status(502).json({
          error: "AI analysis failed. Check backend configuration."
        });
      }

      const analysis = (data.output || [])
        .filter(item => item.type === "message")
        .flatMap(item => item.content || [])
        .filter(item => item.type === "output_text")
        .map(item => item.text)
        .join("\n");

      if (!analysis) {
        return res.status(502).json({
          error: "AI returned an empty result."
        });
      }

      return res.json({
        success: true,
        analysis,
        note: "AI suggestion only. Human verification is required."
      });

    } catch (error) {
      console.error("Photo analysis error:", error.message);

      return res.status(500).json({
        error: "Server error during photo analysis."
      });
    }
  }
);

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      error: err.code === "LIMIT_FILE_SIZE"
        ? "Image must be 5 MB or smaller."
        : "Photo upload failed."
    });
  }

  return res.status(400).json({
    error: err.message || "Invalid request."
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Photo AI backend running on port ${PORT}`);
});
