-- Roda só na primeira subida do container (volume vazio).
-- zflow_owner (criado pelo POSTGRES_USER) é o dono do schema: só as migrations o usam.
-- zflow_app é o papel da aplicação (NOLOGIN): recebe os GRANTs nas migrations e o RLS se aplica a ele.
-- zflow_api é o usuário de login da API e do worker, membro de zflow_app.
CREATE ROLE zflow_app NOLOGIN;
CREATE ROLE zflow_api LOGIN PASSWORD 'dev' IN ROLE zflow_app;
-- Banco dos testes de integração (recriado a cada execução).
CREATE DATABASE zflow_teste OWNER zflow_owner;
-- Shadow database do Prisma Migrate (migrate dev / migrate diff recriam o schema nele).
CREATE DATABASE zflow_shadow OWNER zflow_owner;
