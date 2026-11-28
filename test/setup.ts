import "reflect-metadata";
import ErrorAlerts from "../src/utils/errorAlerts";

process.env.CHAVE_JWT = "chave-somente-para-testes-com-32-caracteres";
process.env.CRON_SECRET = "segredo-de-teste";
process.env.RECOVERY_PASSWORD = "recuperacao-de-teste";

// Os testes nunca enviam alertas para fora
export const alerts: unknown[] = [];
ErrorAlerts.sendAlert = async (error: unknown) => { alerts.push(error); };
ErrorAlerts.sendDefaultAlert = async (error: unknown) => { alerts.push(error); };
