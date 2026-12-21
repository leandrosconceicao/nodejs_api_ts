import mongoose from "mongoose"
import express, { NextFunction } from "express";
import ApiResponse from "../models/base/ApiResponse";
import Jwt from "jsonwebtoken";
import ValidationError from "../models/errors/ValidationError";
import InvalidParameter from "../models/errors/InvalidParameters";
import NotFoundError from "../models/errors/NotFound";
import DuplicateError from "../models/errors/DuplicateError";
import { AxiosError } from "axios";
import {z} from "zod";
import ErrorAlerts from "../utils/errorAlerts";

export default function(err: Error, req: express.Request, res: express.Response, next: NextFunction) {
    
    if (err instanceof z.ZodError) {
        return ApiResponse.invalidParameter(err.issues).send(res);
    }
    if ((err as any).code === 11000) {
        return new DuplicateError(err).send(res);
    }
    if (err instanceof mongoose.Error.CastError) {
        return ApiResponse.badRequest(err.message).send(res);
    }
    if (err instanceof mongoose.Error.ValidationError) {
        return new ValidationError(err).send(res);
    }
    if (err instanceof Jwt.JsonWebTokenError) {
        return ApiResponse.unauthorized().send(res);
    }
    if (err instanceof InvalidParameter) {
        return err.send(res);
    }
    if (err instanceof NotFoundError) {
        return err.send(res);
    }
    if (err instanceof AxiosError) {
        // Sem resposta (rede, tempo esgotado) não há status: vira erro do servidor
        const status = err.response?.status;
        const message = (err.response?.data as any)?.mensagem;
        if (status && status < 499) {
            return ApiResponse.badRequest(message).send(res);
        }
        return ApiResponse.serverError(message).send(res);
    }
    if (err instanceof ApiResponse) {
        return err.send(res);
    }
    if (err instanceof SyntaxError && 'body' in err) {
        console.warn('JSON INVÁLIDO', {ip: req.ip, ua: req.get('User-Agent')});
        return ApiResponse.badRequest("JSON Inválido").send(res);
    }
    if ((err as any).type === "entity.too.large" || (err as any).code === "LIMIT_FILE_SIZE") {
        return new ApiResponse({ statusProcess: false, message: "Conteúdo maior que o permitido", status: 413 }).send(res);
    }
    ErrorAlerts.sendAlert(err, req);
    return ApiResponse.serverError().send(res);
    
}