-- RUC del negocio: solo se guarda en su perfil (no se usa para facturar)
ALTER TABLE "users" ADD COLUMN "businessRuc" VARCHAR(11);
