# ジム行く？

身内でジムの予定、チェックイン、利用時間、月間ランキングを共有するPWAです。

## 現在できること

- Googleログインと自動ログイン
- 許可されたメールアドレスだけの利用
- 行く・行かない予定のリアルタイム共有
- 到着・退出時刻の記録
- 利用履歴の修正と削除
- 月間回数・合計時間ランキング
- 目標回数と通知設定の保存
- 管理者によるメンバー招待
- iPhoneホーム画面への追加
- オフラインキャッシュ
- GitHub ActionsからGitHub Pagesへの自動公開

Firebaseの設定値がない場合は、安全なデモデータで動作します。

## ローカル起動

```bash
npm install
cp .env.example .env.local
npm run dev
```

Firebaseの具体的な準備は [docs/FIREBASE_SETUP.md](docs/FIREBASE_SETUP.md) を参照してください。

## 確認とビルド

```bash
npm run check
```

`dist` にGitHub Pages用の静的ファイルが生成されます。

## 主なファイル

- `src/App.tsx` — 4画面と操作
- `src/AppDataContext.tsx` — ログイン、Firestore接続、デモモード
- `firestore.rules` — メンバー限定のアクセス制御
- `.github/workflows/deploy-pages.yml` — GitHub Pages自動公開
- `vite.config.ts` — PWA設定
