-- Meta's one-time code templates can also name a support contact, and say how long the code is valid.
ALTER TABLE "LoginSender" ADD COLUMN "supportContact" TEXT, ADD COLUMN "codeMinutes" INTEGER NOT NULL DEFAULT 5;
