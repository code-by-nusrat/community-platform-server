import { GoogleGenAI } from "@google/genai";
import { Router } from "express";
import { getGeminiKey } from "../../config/env.js";


export const assistantRouter = Router()

const env = getGeminiKey()

const ai = new GoogleGenAI({ apiKey: env.gemini_api_key })


assistantRouter.get('/general', async (req, res) => {
    const interactions = await ai.interactions.create({
        model: env.gemini_model,
        input: 'explain in one line: How earth rotates'
    })
    console.log(interactions.output_text)
    res.send({
        message: interactions.output_text
    })
})

assistantRouter.get("/stream", async (req, res) => {
    res.setHeader("Content-Type", "text/plain");

    const stream = await ai.interactions.create({
        model: env.gemini_model,
        input: 'explain in one line: How earth rotates'
    })

    for await (const event of stream) {
        console.log(event);
    }

    console.log("Streaming completed!");

    res.end();
});