export class RegexBuilder {
    static searchByName(text: string) {
        // O texto é do usuário: vale literalmente, não como expressão
        return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    }
}