import 'reflect-metadata';
import "./dependencyInjection";
import express from "express";
import cors from "cors";
import db from "../config/db";
import router from "./routes/index";
import pageNotFound from "./middlewares/pageNotFound";
import errorCatcher from "./middlewares/errorCatcher";
import { initializeApp, cert } from "firebase-admin/app";
import serviceAccount from '../firebase_config.json';
import * as dotenv from "dotenv";
import TokenGenerator from "./utils/tokenGenerator";
import { defaultBody } from "./middlewares/bodyLimits";
import { CashRegister } from "./models/CashRegister";
import Counters from "./models/Counters";
import fireAndReport from "./utils/fireAndReport";

var app = express();

dotenv.config();

TokenGenerator.assertKey();

const storageDB = process.env.FIREBASESTORAGE;
const firebaseDb = process.env.FIREBASEDB;

db.on("error", console.log.bind(console, "Erro de conexão"));
db.once("open", () => console.log("Conexão com o banco feita com sucesso"));

initializeApp({
    credential: cert(serviceAccount as any),
    storageBucket: storageDB,
    databaseURL: firebaseDb
})

// Índices únicos não são criados se já houver registros duplicados
for (const model of [CashRegister, Counters]) {
    fireAndReport(model.init());
}

app.disable("x-powered-by");
// Origens abertas de propósito: a sessão vai no cabeçalho, não em cookie, e a web muda de endereço (canais de teste)
app.use(cors());
app.use((_req, res, next) => {
    res.set("X-Content-Type-Options", "nosniff");
    next();
});
app.use(function (req, res, next) {
    if (req.headers['content-type'] && !req.headers['content-type'].includes("multipart")) {
        req.headers['content-type'] = 'application/json';
    }
    next();
});
app.use(defaultBody)

router(app);

app.use(pageNotFound)
app.use(errorCatcher)

const port = process.env.PORT || 80;

// Só atende com o banco conectado; sem ele o processo encerra e a plataforma sobe outro
db.asPromise()
    .then(() => {
        const server = app.listen(port);
        process.once("SIGTERM", () => server.close(() => db.close().then(() => process.exit(0))));
    })
    .catch((error) => {
        console.error("Não foi possível conectar ao banco", error.message);
        process.exit(1);
    });