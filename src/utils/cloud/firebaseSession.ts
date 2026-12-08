import { getAuth } from "firebase-admin/auth";
import { IUsers } from "../../models/Users";

/**
 * Token para o app entrar no Firebase (Realtime Database) com a identidade do usuário
 * da API. As regras em database.rules.json usam estas claims para liberar só os dados
 * da loja do usuário.
 */
export default class FirebaseSession {
    /** Claims lidas pelas regras: a loja vem do usuário no banco, nunca da requisição. */
    static claimsFor(user: IUsers) {
        return {
            storeCode: String(user.storeCode),
            group_user: user.group_user,
        };
    }

    /** Separado para os testes não precisarem do Firebase. */
    static sign = (uid: string, claims: object): Promise<string> => getAuth().createCustomToken(uid, claims);

    static tokenFor(user: IUsers): Promise<string> {
        return FirebaseSession.sign(String(user.id), FirebaseSession.claimsFor(user));
    }
}
