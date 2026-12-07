import type { NextApiRequest, NextApiResponse } from "next";
import OpenAI from "openai";
import * as cookie from "cookie";
import prisma from "../../lib/prisma";
import { verifyToken } from "../../lib/auth";

type ChatResponse = { response?: string; error?: string };

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ChatResponse>
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { token } = cookie.parse(req.headers.cookie || "");
  if (!token || !verifyToken(token)) {
    return res.status(401).json({ error: "Please sign in to use the chatbot." });
  }

  const message =
    typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (!message) {
    return res.status(400).json({ error: "Enter a message to continue." });
  }

  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    return res.status(503).json({
      error: "Chatbot is not configured. Set OPENAI_API_KEY in the project .env file.",
    });
  }

  try {
    let alertContext = "";
    if (/\b(report|alert)\b/i.test(message)) {
      const alerts = await prisma.alerts.findMany({
        orderBy: { timestamp: "desc" },
        take: 50,
        select: {
          technique: true,
          severity: true,
          timestamp: true,
          user_name: true,
          rule: true,
          source_ip: true,
        },
      });

      alertContext = alerts.length
        ? alerts
            .map(
              (alert, index) =>
                `${index + 1}. Type: ${alert.technique ?? "Unknown"} | Severity: ${alert.severity ?? "Unknown"} | Time: ${alert.timestamp?.toISOString() ?? "Unknown"} | User: ${alert.user_name ?? "Unknown"} | Rule: ${alert.rule ?? "Unknown"} | IP: ${alert.source_ip ?? "Unknown"}`
            )
            .join("\n")
        : "No alerts are currently available.";
    }

    const systemPrompt =
      "You are an assistant for a SIEM platform. Provide clear, concise, actionable security insights in professional Markdown. When relevant, organize answers into Summary, Critical Threats, and Recommended Actions. Do not invent alert data.";

    const completion = await new OpenAI({ apiKey }).chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0.2,
      messages: [
        {
          role: "system",
          content: alertContext
            ? `${systemPrompt}\n\nRecent alerts:\n${alertContext}`
            : systemPrompt,
        },
        { role: "user", content: message },
      ],
    });

    const response = completion.choices[0]?.message?.content?.trim();
    if (!response) {
      return res.status(502).json({ error: "The chat service returned an empty response." });
    }

    return res.status(200).json({ response });
  } catch (error) {
    console.error("Chat request failed:", error);
    return res.status(502).json({ error: "Chat request failed. Check the server logs and API key." });
  }
}
