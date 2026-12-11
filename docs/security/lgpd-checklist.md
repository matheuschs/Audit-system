# LGPD — mapa de dados pessoais e checklist

Levantamento técnico do que o sistema trata, para a pessoa encarregada (DPO) e o jurídico decidirem. **Não é parecer jurídico** e
não afirma conformidade: aponta o que o código faz e o que falta decidir.

## Dados pessoais tratados

| Dado | Titular | Onde | Quem vê | Finalidade |
|---|---|---|---|---|
| Nome, e-mail, telefone | colaboradores (usuários) | `usuarios`, `audit_logs.usuario_nome`, notificações | quem tem `usuario.listar`; telas de equipe e desempenho conforme perfil | autenticar, escalar, notificar |
| Senha | colaboradores | `usuarios.senha_hash` (bcrypt) | ninguém (nem admin) | autenticação |
| Nome do líder/gerente, telefone e e-mail da loja | colaboradores das lojas (não necessariamente usuários) | `lojas` (`lider_responsavel`, `gerente_nome`, `lider_pab`, `gerente_hibrido`, `multiplicadora`, `supervisor`, `telefone`, `email`, `novo_email`), vindos das planilhas comercial e de PDVs | `loja.listar` | cadastro e contato da loja |
| E-mail e gestor da regional | colaboradores | `regionais.email`, `regionais.gestor_usuario_id` | `loja.listar` | contato da regional |
| Destino e conteúdo das notificações | colaboradores | `notificacoes`, `notificacao_envios.destinatario` (e-mail/telefone copiado na emissão), `push_subscricoes` (endpoint, `user_agent`) | o próprio usuário; o histórico de envios (destino mascarado) com `notificacao.regras_gerenciar` | avisar sobre auditorias |
| Linhas de importação de usuários | colaboradores | `usuario_importacoes` (nome e e-mail por linha) | quem tem `usuario.criar` **e** `perfil.gerenciar` | cadastro em massa |
| IP e navegador (`user_agent`) | colaboradores | `audit_logs`, `refresh_tokens`, `auditoria_jornada_sessoes`, `auditoria_contagem_ia_analises.ip` | `log.visualizar` (ADMIN) | trilha e segurança |
| E-mail digitado em login falho | qualquer pessoa | `audit_logs.contexto` | ADMIN | detectar ataque |
| Fotos e PDFs (evidências, fotos de contagem) | colaboradores e eventualmente clientes/terceiros nas imagens | disco (`uploads/`), `auditoria_evidencias` | quem alcança a auditoria | prova de divergência e tratativa |
| Justificativas e pareceres (texto livre) | colaboradores | `auditoria_justificativas` | quem alcança a auditoria | tratativa |
| Desempenho do auditor (metas, feedback, jornada) | colaboradores | `auditoria_jornada_sessoes`, `auditoria_jornada_etapas`, `auditor_metas`, `auditor_feedbacks` | o próprio auditor; gestores/diretoria conforme RN-37 | gestão de equipe |
| Atividade por pessoa na contagem (setor, horários, pausas pessoais, substituição e motivo) | colaboradores | `auditoria_area_auditores`, `auditoria_pausas_pessoais` | quem alcança a auditoria | organizar a contagem e descontar pausas do tempo |
| Observação em leitura sem cadastro e motivo de ajuste de quantidade (texto livre, com o autor) | colaboradores | `auditoria_leitura_notas`, `auditoria_ajustes_quantidade`, `audit_logs`; a observação também vai ao e-mail do gestor (`notificacao_envios.corpo`) | quem alcança a auditoria; o gestor notificado | tratar a pendência; rastrear a edição |
| CNPJ, endereço da loja | pessoas jurídicas | `lojas` | `loja.listar` | cadastro (não é dado pessoal, mas é sigiloso) |
| Imagens enviadas à OpenAI | possíveis terceiros nas fotos | OpenAI (provedor externo) | OpenAI | contagem visual (opcional) |

## Pontos de atenção técnicos

| # | Ponto | Situação |
|---|---|---|
| L-01 | **Minimização**: o Gestor de Auditoria lista todos os usuários da rede (S-09) | aberto — decidir se precisa mesmo |
| L-02 | **Operador externo**: fotos de contagem vão à OpenAI (EUA). Precisa de base legal, cláusula contratual e aviso aos titulares. Desligada por padrão (`VISUAL_COUNT_ENABLED=false`); no `.env` da máquina de desenvolvimento está ligada (`true`) em 05/11/2026 | decisão jurídica antes de ligar em produção |
| L-03 | **Retenção**: não há prazo nem rotina de descarte para evidências, logs, notificações, sessões e arquivos importados. `audit_logs` é imutável **por desenho** (trilha) | definir prazos — nada é apagado automaticamente |
| L-04 | **Exclusão de usuário** é lógica (`deleted_at`): o histórico (auditorias, logs) permanece, atribuído ao usuário | coerente com a obrigação de guardar a trilha; documentar a base legal (legítimo interesse / obrigação) |
| L-05 | **Direitos do titular** (acesso, correção, eliminação, portabilidade): não há tela nem rotina; atendimento seria manual pelo ADMIN | processo a definir |
| L-06 | **Logs de aplicação** redigem senha/token/cookie; **não** mascaram e-mail ou IP | aceitável; avaliar mascarar e-mail em log de erro |
| L-07 | **Fotos podem conter pessoas** (clientes, colaboradores) | orientar o auditor a evitar rostos; sem detecção automática |
| L-08 | **Incidente**: não há procedimento de notificação à ANPD/titulares | ver [SECURITY.md](SECURITY.md) (seção Incidentes) para o esqueleto |
| L-09 | **Segurança** (art. 46): senha com bcrypt, TLS em produção, escopo por loja, trilha imutável, CSP | ver [security-review.md](security-review.md) |
| L-10 | **Acesso pela rede local** na máquina de desenvolvimento: a 8080 é HTTP, sem TLS, e a 8443 usa certificado autoassinado (S-23). Dado real nesse ambiente trafega assim | temporário; desfazer ao fim do teste |

## Retenção proposta (a validar com o jurídico)

| Dado | Proposta | Observação |
|---|---|---|
| `audit_logs` | ≥ 5 anos | trilha; imutável |
| Evidências e resultado de auditoria | enquanto durar a obrigação fiscal/contábil da auditoria | |
| Sessões (`refresh_tokens`) expiradas/revogadas | 90 dias | `limparExpirados()` existe no repositório, só remove expirados e nada no `backend/src` o chama |
| Notificações (`notificacoes`, `notificacao_envios`) | 12 meses | o envio guarda o destino e o corpo renderizado |
| Arquivos de importação (planilhas) | 90 dias após a aplicação | saldo e produtos raramente têm dado pessoal; as de **lojas** (nomes de líder/gerente, telefone, e-mail) e de **usuários** têm |
| Login falho (e-mail digitado) | 12 meses, junto com o `audit_logs` | |

Nada acima foi implementado: **nenhum dado é apagado automaticamente** sem regra de negócio aprovada.
