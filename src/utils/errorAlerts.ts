import axios from "axios";
import * as dotenv from "dotenv";
import {Request} from "express";
import redact from "./redact";

dotenv.config();

const TELEGRAM_API_URL = process.env.TELEGRAM_API_URL;
const BOT_TOKEN = process.env.TELEGRAMKEY;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

export default class ErrorAlerts {

    static async sendAlert(error: unknown, req: Request) {
        
        try {
            await axios.post(`${TELEGRAM_API_URL}/bot${BOT_TOKEN}/sendMessage`, {
                "chat_id": CHAT_ID,
                "text": `Houve um erro não tratado\n${error}\n\nURL: ${req.url}\nMETHOD: ${req.method}\nBODY: ${redact(req.body)}\n\nIP: ${req.ip}`
            });
        } catch (e) {
            console.log("Falha ao enviar alerta:", (e as Error).message);
        }
    }

    static async sendDefaultAlert(error: unknown, info: any = undefined) {
        
        try {
            await axios.post(`${TELEGRAM_API_URL}/bot${BOT_TOKEN}/sendMessage`, {
                "chat_id": CHAT_ID,
                "text": `Houve um erro não tratado\n${error}INFO: ${info ? redact(info) : ""}`
            });
        } catch (e) {
            console.log("Falha ao enviar alerta:", (e as Error).message);
        }
    }
}