import { IUsers, IUserSearchQuery, userPatchValidation, userValidaton } from "../../models/Users";
import { z } from "zod";
import mongoose from "mongoose";
var ObjectId = mongoose.Types.ObjectId;
import { NextFunction, Request, Response } from "express";
import ApiResponse from "../../models/base/ApiResponse";
import TokenGenerator from "../../utils/tokenGenerator";
import { booleanStringValidation, idValidation } from "../../utils/defaultValidations";
import { DELETED_SEARCH } from "../../models/base/MongoDBFilters";
import { RegexBuilder } from "../../utils/regexBuilder";
import { autoInjectable, inject } from "tsyringe";
import IUserRepository from "../../domain/interfaces/IUserRepository";
import BadRequestError from "../../models/errors/BadRequest";
import { UserDto } from "../../domain/dtos/users/user_dto";
import { assertCanAccessUser, assertCanCreateUser, assertCanPatchUser } from "../../domain/policies/userPolicy";
import fireAndReport from "../../utils/fireAndReport";

import * as dotenv from "dotenv";
import { scopedStore } from "../../domain/policies/storePolicy";
import FirebaseSession from "../../utils/cloud/firebaseSession";
import { generateTemporaryPassword, hashPassword, newPasswordValidation, verifyPassword } from "../../utils/passwords";

dotenv.config();
@autoInjectable()
class UserController {

  constructor(
    @inject("IUserRepository") private readonly userRepository: IUserRepository
  ) { }

  add = async (req: Request, res: Response, next: Function) => {
    try {

      const data = userValidaton.parse(req.body);

      assertCanCreateUser(req.autenticatedUser!, data);

      data.pass = await hashPassword(data.pass);

      const users = await this.userRepository.addUser(data as IUsers);

      return ApiResponse.success(new UserDto(users), 201).send(res);
    } catch (e) {
      next(e);
    }
  }

  delete = async (req: Request, res: Response, next: Function) => {
    try {
      const id = idValidation.parse(req.params.id);
      
      assertCanAccessUser(req.autenticatedUser!, await this.userRepository.findOne(id));

      const process = await this.userRepository.delete(id, req.autenticatedUser?.id);

      if (!process) {
        return ApiResponse.notFound().send(res);
      }

      return ApiResponse.success(new UserDto(process)).send(res);

    } catch (e) {
      next(e);
    }
  }

  patch = async (req: Request, res: Response, next: Function) => {
    try {
      const id = idValidation.parse(req.params.id);
      const user = userPatchValidation.parse(req.body);

      assertCanPatchUser(req.autenticatedUser!, await this.userRepository.findOne(id), user);

      // A obrigação de trocar só termina com a troca feita pela própria pessoa. A tela de edição
      // envia `false` sempre que o reset não é pedido, o que liberaria a senha temporária
      if (!user.changePassword) {
        delete user.changePassword;
      }

      if (user.pass) {
        user.pass = await hashPassword(user.pass);
      }
      // Redefinição: senha temporária aleatória, entregue uma única vez a quem pediu
      const temporaryPassword = user.changePassword ? generateTemporaryPassword() : undefined;

      if (temporaryPassword) {
        user.pass = await hashPassword(temporaryPassword);
      }

      const updatedUser = await this.userRepository.updateUser(id, user as IUsers);

      if (!updatedUser) {
        return ApiResponse.notFound().send(res);
      }
      
      if (temporaryPassword) {
        res.set("Cache-Control", "no-store");
        return ApiResponse.success({ ...new UserDto(updatedUser), temporaryPassword }).send(res);
      }

      return ApiResponse.success(new UserDto(updatedUser)).send(res);
    } catch (e) {
      next(e);
    }
  }

  updateUserData = async (req: Request, res: Response, next: NextFunction) => {
    try {

      const id = idValidation.parse(req.params.id);

      const data = z.object({
        username: z.string().min(1).optional(),
        newPass: newPasswordValidation.optional(),
        confirmationPass: z.string().min(1).optional(),
      })
        .parse(req.body);

      const user = await this.userRepository.findOne(id)

      assertCanAccessUser(req.autenticatedUser!, user);

      if (data.newPass && !data.confirmationPass)
        throw new BadRequestError("Informe a senha atual");

      if (data.confirmationPass && !await verifyPassword(data.confirmationPass, user.pass))
        throw new BadRequestError("Senha atual é inválida");

      // Impede, por exemplo, que a senha temporária seja mantida
      if (data.newPass && data.newPass === data.confirmationPass)
        throw new BadRequestError("A nova senha deve ser diferente da atual");

      let userUpdate: Partial<IUsers> = {};

      if (data.username) userUpdate.username = data.username;
      if (data.newPass) {
        userUpdate.pass = await hashPassword(data.newPass);
        userUpdate.changePassword = false;
      }

      if (!Object.values(userUpdate).length)
        throw new BadRequestError("Nenhum dado foi informado")

      const userUpdated = await this.userRepository.updateUser(id, userUpdate)

      if (!userUpdated) {
        return ApiResponse.notFound().send(res);
      }

      ApiResponse.success(new UserDto(userUpdated)).send(res);
    } catch (e) {
      next(e);
    }
  }

  findOne = async (req: Request, res: Response, next: NextFunction) => {
    try {

      const id = idValidation.parse(req.params.id);

      const user = await this.userRepository.findOne(id);

      return ApiResponse.success(new UserDto(user)).send(res);

    } catch (e) {
      next(e);
    }
  }

  findAll = async (req: Request, res: Response, next: NextFunction) => {

    try {

      const query: IUserSearchQuery = {};

      z.object({
        storeCode: idValidation.optional(),
        group_user: z.string().min(1).optional(),
        username: z.string().min(1).optional(),
        email: z.string().min(1).optional(),
        isActive: booleanStringValidation.optional()
      }).transform((data) => {
        query.deleted = DELETED_SEARCH;
        if (data.storeCode) {
          query.storeCode = new ObjectId(data.storeCode)
        }
        if (data.group_user) {
          query.group_user = data.group_user;
        }

        if (data.username) {
          query.username = RegexBuilder.searchByName(data.username);
        }
        if (data.isActive !== undefined) {
          query.isActive = data.isActive;
        }

        if (data.email) {
          query.email = data.email;
        }
      }).parse(req.query);

      const storeCode = scopedStore(req.autenticatedUser!, query.storeCode?.toString());
      if (storeCode) {
        query.storeCode = new ObjectId(storeCode);
      }

      req.result = this.userRepository.findAll(query);

      next();
    } catch (e) {
      next(e);
    }
  }

  parsedFindAll(req: Request, res: Response, next: NextFunction) {
    try {
      const users = req.result;

      return ApiResponse.success(UserDto.toList(users)).send(res);
    } catch (e) {
      next(e);
    }
  }

  /** Token para o usuário logado entrar no Firebase; vale só para a própria loja. */
  firebaseToken = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const token = await FirebaseSession.tokenFor(req.autenticatedUser!);

      res.set("Cache-Control", "no-store");
      return ApiResponse.success({ token }).send(res);
    } catch (e) {
      next(e);
    }
  }

  authenticate = async (req: Request, res: Response, next: NextFunction) => {

    try {
      const body = z.object({
        email: z.string().min(1),
        password: z.string().min(1),
        firebaseToken: z.string().optional(),
      }).parse(req.body);

      const users = await this.userRepository.autenticateUser(body.email, body.password);

      const authToken = TokenGenerator.generate(users);

      res.set("Authorization", authToken);
      res.set("Access-Control-Expose-Headers", "*");

      if (body.firebaseToken && users.token != body.firebaseToken) {
        fireAndReport(this.userRepository.updateUserToken(users.id, body.firebaseToken));
      }
      return ApiResponse.success(new UserDto(users)).send(res);
    } catch (e) {
      next(e);
    }
  }

  updatePass = async (req: Request, res: Response, next: Function) => {
    try {
      const id = idValidation.parse(req.params.id);
      const data = z.object({
        activePassword: z.string().min(1),
        newPassword: newPasswordValidation
      }).parse(req.body);

      await this.userRepository.updateUserPassword(id, data.activePassword, data.newPassword);

      return ApiResponse.success().send(res);
    } catch (e) {
      next(e);
    }
  }
}

export { UserController }
