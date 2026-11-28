import ErrorAlerts from "./errorAlerts";

/** Executa um efeito secundário sem bloquear a resposta e sem deixar rejeições sem tratamento. */
export default function fireAndReport(task: Promise<unknown>): void {
    task.catch((e) => ErrorAlerts.sendDefaultAlert(e));
}
