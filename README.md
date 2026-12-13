# usage-band

פס צבעוני דק מעל תיבת ההודעה ב-Claude Code (טרמינל ודסקטופ): כמה מההקשר של הסשן מלא, וכמה נוצל ממכסת חמש השעות ומהמכסה השבועית של החשבון, עם שעת האיפוס לפי שעון ישראל. ירוק, כתום ואדום לפי המצב, והודעה קופצת כשההקשר חוצה 80% או מכסה חוצה 90%. לא צורך טוקנים.

A thin colored band above the prompt: context fill, and the account's 5-hour and weekly limits with their reset time (Israel time). Uses no tokens.

## התקנה / Install

בטרמינל (From a shell):

```
claude plugin install usage-band --marketplace dovi-shachor/usage-band
```

או בתוך סשן בטרמינל (At the prompt of a terminal session):

```
/plugin install usage-band --marketplace dovi-shachor/usage-band
```

לאשר `y` להוספת המרקטפלייס, ולבחור את ההיקף user. הפס יופיע בכל סשן חדש, גם באפליקציית הדסקטופ.

The repository is private: you need access on GitHub, and a git credential for github.com on your computer (`gh auth login`, then `gh auth setup-git`).

עדכון / Update: `claude plugin update usage-band`
