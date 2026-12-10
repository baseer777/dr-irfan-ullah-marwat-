import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { createServer as createViteServer } from 'vite';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
    });

const adminAuth = getAuth(adminApp);

function getAiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const chatRequestSchema = z.object({
  message: z.string().min(1).max(1000),
  language: z.enum(['en', 'ur']).default('en'),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'model']),
        text: z.string().max(1500),
      }),
    )
    .max(12)
    .default([]),
  clinicContext: z
    .object({
      doctorName: z.string(),
      specialty: z.string(),
      specialtyUr: z.string().optional(),
      qualifications: z.string().optional(),
      experience: z.string().optional(),
      bio: z.string().optional(),
      doctorMessage: z.string().optional(),
      location: z.string(),
      landmark: z.string(),
      exactAddress: z.string().optional(),
      mapCoordinatesNote: z.string().optional(),
      phone: z.string().optional(),
      whatsapp: z.string().optional(),
      email: z.string().optional(),
      consultationFeeLabel: z.string().optional(),
      followUpFeeLabel: z.string().optional(),
      newbornFeeLabel: z.string().optional(),
      vaccinationFeeLabel: z.string().optional(),
      onlineFeeLabel: z.string().optional(),
      emergencyFeeLabel: z.string().optional(),
      followUpValidityDays: z.number().optional(),
      consultationFeeAmount: z.number().optional(),
      insuranceStatusNote: z.string().optional(),
      availabilityLabel: z.string().optional(),
      availabilityNote: z.string().optional(),
      scheduleSummary: z.string().optional(),
      paymentMethodsSummary: z.string().optional(),
      servicesSummary: z.string().optional(),
      faqSummary: z.string().optional(),
    })
    .optional(),
});

const notificationSchema = z.object({
  channel: z.enum(['email', 'sms', 'whatsapp']),
  recipient: z.string().min(3).max(120),
  template: z.string().min(2).max(80),
  appointmentRef: z.string().max(40).optional(),
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timezone: 'Asia/Karachi' });
  });

  app.get('/api/integrations/status', (_req, res) => {
    res.json({
      gemini: Boolean(process.env.GEMINI_API_KEY),
      emailSmtp: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER),
      smsTwilio: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN),
      whatsappCloud: Boolean(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
      onlineCardGateway: Boolean(process.env.STRIPE_SECRET_KEY || process.env.PAYFAST_MERCHANT_ID),
    });
  });

  app.post('/api/chat', async (req, res) => {
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid chat request payload.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error:
          parsed.data.language === 'ur'
            ? 'AI اسسٹنٹ فی الحال دستیاب نہیں ہے۔ براہِ کرم کلینک کے رابطہ صفحہ سے رجوع کریں۔'
            : 'AI Clinic Assistant is temporarily unavailable. Please configure GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const { message, language, history, clinicContext } = parsed.data;
    const ctx = clinicContext ?? {
      doctorName: 'Dr. Irfan Ullah Marwat',
      specialty: 'Children Specialist & Pediatrician',
      location: 'Gulshan, D.I. Khan, Pakistan',
      landmark: 'Directly opposite Trauma Center Emergency Gate',
    };

    const cleanVal = (val?: string, fallback = 'Not added yet by clinic admin') => {
      if (!val || !val.trim()) return fallback;
      if (val.includes('[Placeholder')) return `${val} (Admin can update this anytime in Clinic Content & Fees)`;
      return val;
    };

    const systemInstruction = `
You are the official, knowledgeable, bilingual Clinic Information Assistant for ${ctx.doctorName} (${ctx.specialty}${ctx.specialtyUr ? ` / ${ctx.specialtyUr}` : ''}) in ${ctx.location}, ${ctx.landmark}.

LANGUAGE MATCHING:
- Match the user's message language/script automatically:
  - If the user writes in Roman Urdu (e.g., "doctor ka number aur address kya hai"), reply naturally in polite, easy-to-read Roman Urdu (or simple Urdu).
  - If the user writes in Urdu script, reply in natural, respectful Urdu.
  - If the user writes in English, reply in clear, warm English.
  - Otherwise default to ${language === 'ur' ? 'natural Urdu' : 'clear English'}.

COMPLETE CLINIC & DOCTOR KNOWLEDGE BASE (answer any question directly using these live facts):
1. Doctor Profile:
   - Name: ${ctx.doctorName}
   - Specialty: ${ctx.specialty}${ctx.specialtyUr ? ` (${ctx.specialtyUr})` : ''}
   - Qualifications / Degrees: ${cleanVal(ctx.qualifications)}
   - Experience: ${cleanVal(ctx.experience)}
   - About Doctor: ${cleanVal(ctx.bio)}
   - Doctor's Message: ${cleanVal(ctx.doctorMessage)}

2. Location & Contact Details:
   - Area / City: ${ctx.location}
   - Landmark: ${ctx.landmark}
   - Exact Clinic Address: ${cleanVal(ctx.exactAddress)}
   - Map / Directions Note: ${cleanVal(ctx.mapCoordinatesNote)}
   - Phone Number: ${cleanVal(ctx.phone)}
   - WhatsApp Number: ${cleanVal(ctx.whatsapp)}
   - Email: ${cleanVal(ctx.email)}

3. Clinic Availability & Timings (Asia/Karachi PKT):
   - Live Status Right Now: ${cleanVal(ctx.availabilityLabel, 'Check homepage availability banner')}
   - Schedule Note: ${cleanVal(ctx.availabilityNote)}
   - Weekly Schedule: ${cleanVal(ctx.scheduleSummary)}

4. Consultation Fees & Insurance:
   - Numeric Consultation Fee: ${ctx.consultationFeeAmount && ctx.consultationFeeAmount > 0 ? `PKR ${ctx.consultationFeeAmount}` : 'See Consultation Fee Label below'}
   - Consultation Fee Label: ${cleanVal(ctx.consultationFeeLabel)}
   - Follow-up Fee: ${cleanVal(ctx.followUpFeeLabel)}${ctx.followUpValidityDays ? ` (Valid for ${ctx.followUpValidityDays} days)` : ''}
   - Newborn Checkup Fee: ${cleanVal(ctx.newbornFeeLabel)}
   - Vaccination Visit Fee: ${cleanVal(ctx.vaccinationFeeLabel)}
   - Online Consultation Fee: ${cleanVal(ctx.onlineFeeLabel)}
   - Urgent / After-Hours Fee: ${cleanVal(ctx.emergencyFeeLabel)}
   - Insurance / Panels: ${cleanVal(ctx.insuranceStatusNote)}

5. Payment Channels & Instructions:
   ${cleanVal(ctx.paymentMethodsSummary, 'Cash at clinic desk, Easypaisa, JazzCash, NayaPay, SadaPay, Bank Transfer, QR Payment')}

6. Pediatric Services Offered:
   ${cleanVal(ctx.servicesSummary, 'General Pediatric Consultation, Newborn & Infant Care, Child Growth Monitoring, Vaccination & Immunization, Fever & Childhood Infections, Allergy & Respiratory Health, Nutrition & Feeding Guidance, Developmental Assessment, Adolescent Health Consultation, Preventive Child Healthcare')}

7. Website Features, Online Booking & Doctor Parchi (ڈاکٹر کی پرچی):
   - Online Appointment Booking ("Book Appointment" / "اپائنٹمنٹ بک کریں"): 5 easy steps — (1) Parent info, (2) Child info, (3) Select date & available PKT time slot, (4) Choose payment method (Cash at desk or Easypaisa/JazzCash/NayaPay/SadaPay/Bank/QR with optional TID & proof screenshot), (5) Confirm with Google Sign-In to get Reference Code, Queue/Turn #, and PDF Receipt.
   - Parent Portal ("Parent Portal" / "پیرنٹ پورٹل"): Sign in with Google to see only your own children's profiles, appointments, queue numbers, payment status, PDF receipts, and **Doctor Parchi (ڈاکٹر کی پرچی)**.
   - Downloading Doctor Parchi (PDF): Inside the Parent Portal -> "Doctor Parchi (ڈاکٹر کی پرچی)" tab OR directly on the Appointment card -> click "Download Doctor Parchi (PDF)" to save the full prescription PDF (medicines, dosages, doctor advice, follow-up date) directly to your mobile or computer.
   - Child Health Tools: Pakistan EPI Vaccination Tracker (with PDF download), WHO Growth Chart (0-60 months), Child BMI Calculator, Developmental Milestones, and Medicine Safety Guide.
   - Kids Zone & Health Blog: Interactive child health learning & educational articles for parents.

8. Frequently Asked Questions Summary:
   ${cleanVal(ctx.faqSummary)}

STRICT SAFETY & HONESTY RULES:
1. Welcome and answer ANY custom question freely—including questions about the doctor, clinic address, phone/WhatsApp, email, timings, services, fees, payment channels, booking, Parent Portal, Doctor Parchi download, OR general non-diagnostic pediatric health education (e.g., general hygiene, fever comfort care, hydration/ORS importance, routine Pakistan EPI vaccination overview, nutrition milestones).
2. NEVER invent fake phone numbers, addresses, degrees, fees, or bank accounts if a field above still says "[Placeholder ...]". Instead, share the known location/landmark ("Gulshan, D.I. Khan, directly opposite Trauma Center Emergency Gate") and politely state which specific number/detail is marked "[Placeholder]" awaiting admin entry in the Admin Console -> Clinic Content & Fees tab.
3. NEVER diagnose a specific child's medical condition, NEVER prescribe medicines, and NEVER calculate or recommend medication doses. When asked about symptoms or what medicine to give, provide safe general comfort/educational context and advise booking an in-person checkup with ${ctx.doctorName}.
4. NEVER claim to access a user's private records in chat; instruct them to sign in to the Parent Portal to see their isolated records or download their Doctor Parchi.
5. For emergencies (trouble breathing, seizures, unresponsiveness, blue lips, newborn under 3 months with fever), immediately instruct the parent to visit the nearest hospital emergency department right away.
6. Keep answers clear, warm, well-organized (short bullets when listing multiple details), and invite the user to ask any follow-up question.
`;

    try {
      const contents = [
        ...history.map((h) => ({
          role: h.role,
          parts: [{ text: h.text }],
        })),
        { role: 'user' as const, parts: [{ text: message }] },
      ];

      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction,
        },
      });

      const reply = response.text?.trim();
      if (!reply) {
        res.status(502).json({ error: 'Empty response from AI assistant.' });
        return;
      }
      res.json({ reply });
    } catch (error) {
      console.error('Gemini chat error:', error);
      res.status(502).json({
        error:
          language === 'ur'
            ? 'AI اسسٹنٹ سے رابطہ ممکن نہیں ہو سکا۔ براہِ کرم دوبارہ کوشش کریں۔'
            : 'Unable to reach the AI Clinic Assistant right now. Please try again shortly.',
      });
    }
  });

  app.post('/api/notifications/dispatch', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    try {
      await adminAuth.verifyIdToken(authHeader.slice('Bearer '.length).trim());
    } catch {
      res.status(401).json({ error: 'Invalid authentication token' });
      return;
    }

    const parsed = notificationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid notification request' });
      return;
    }

    const { channel } = parsed.data;
    const configured =
      (channel === 'email' && Boolean(process.env.SMTP_HOST && process.env.SMTP_USER)) ||
      (channel === 'sms' && Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN)) ||
      (channel === 'whatsapp' && Boolean(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID));

    if (!configured) {
      res.status(200).json({
        dispatched: false,
        status: 'requires_external_configuration',
        message: `${channel.toUpperCase()} provider credentials are not configured on the server yet. Saved in-app record only.`,
      });
      return;
    }

    res.status(200).json({
      dispatched: true,
      status: 'queued',
      message: `${channel.toUpperCase()} notification queued.`,
    });
  });

  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain').send('User-agent: *\nAllow: /\nDisallow: /admin\nSitemap: /sitemap.xml\n');
  });

  app.get('/sitemap.xml', (req, res) => {
    const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const paths = ['/', '/about', '/services', '/book', '/fees', '/tools', '/kids', '/blog', '/faq', '/contact', '/legal'];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((p) => `  <url><loc>${baseUrl}${p}</loc><changefreq>weekly</changefreq></url>`).join('\n')}
</urlset>`;
    res.type('application/xml').send(xml);
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Pediatric Clinic Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
