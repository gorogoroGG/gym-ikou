# Firebaseの初回設定

ここだけはFirebaseを所有する本人のGoogleアカウントで操作する必要があります。

## 1. 無料プロジェクトを作る

1. [Firebase Console](https://console.firebase.google.com/) を開く
2. 「プロジェクトを作成」を選ぶ
3. プロジェクト名を `gym-ikou` などにする
4. Google Analyticsは、このアプリではオフでよい
5. 料金プランは無料のSparkのままにする

## 2. Webアプリを登録する

1. プロジェクト概要の `</>` を選ぶ
2. アプリ名を「ジム行く？」にする
3. Firebase Hostingは有効にしない
4. 表示された `firebaseConfig` の値を `.env.local` に入れる

```bash
cp .env.example .env.local
```

値は次の6項目です。

- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`

## 3. Googleログインを有効にする

1. Firebase Consoleの「Authentication」を開く
2. 「始める」を選ぶ
3. ログイン方法から「Google」を有効にする
4. サポートメールを選んで保存する

GitHub Pages公開後は、Authenticationの承認済みドメインへ `<ユーザー名>.github.io` を追加します。

## 4. Firestoreを作る

1. 「Firestore Database」を開く
2. データベースを作成する
3. ロケーションは `asia-northeast1` など利用者に近い場所を選ぶ
4. 最初は本番環境モードを選ぶ

## 5. 安全ルールを反映する

プロジェクトフォルダで次を実行します。

```bash
npx firebase-tools login
npx firebase-tools use --add
npx firebase-tools deploy --only firestore:rules,firestore:indexes
```

## 6. 最初の管理者を登録する

最初の1人だけはFirebase Consoleから登録します。

1. Firestoreで `allowedEmails` コレクションを作る
2. ドキュメントIDを、自分のGoogleメールアドレスにする
3. 任意のフィールド `email` に同じメールアドレスを入れて保存する
4. アプリからGoogleログインする
5. 自動作成された `members/{自分のUID}` を開く
6. `role` を `member` から `admin` に変更する

以後はアプリの設定画面から、ほかのメンバーを招待できます。

## 7. GitHub Pagesの環境変数

GitHubリポジトリの Settings → Secrets and variables → Actions に、`.env.local` と同じ6項目をRepository secretsとして登録します。

その後、Settings → Pages → Sourceで「GitHub Actions」を選びます。`main` ブランチへ更新すると自動公開されます。
