-- Staff can log in with their phone number, so a number can belong to one account only.
CREATE UNIQUE INDEX "users_phone_key" ON "users"("phone");
