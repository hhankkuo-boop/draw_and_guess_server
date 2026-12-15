/**
 * 抽選單字。負責人:徐育聖
 */
import words from "../data/words.json" with { type: "json" };

export class WordService {
    private static readonly categories = Object.values(words);
    static readonly all = this.categories.flat();

    // 先等機率抽一個能湊齊選項的類別，再從類別內不放回抽字。
    static pickChoices(
        choiceCount = 3,
        usedWords: ReadonlySet<string> = new Set(),
    ): string[] {

        const count = Math.floor(choiceCount);
        if (count < 1) return [];

        const eligible = this.categories
            .map(category => category.filter(word => !usedWords.has(word)))
            .filter(category => category.length >= count);
        if (!eligible.length) return [];

        const availableWords = eligible[Math.floor(Math.random() * eligible.length)];
        const choices: string[] = [];
        while (choices.length < count) {
            const randomChoiceIndex = Math.floor(Math.random() * availableWords.length);
            choices.push(availableWords.splice(randomChoiceIndex, 1)[0]);
        }

        return choices;
    }
}
