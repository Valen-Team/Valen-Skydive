import assert from 'node:assert/strict'
import test from 'node:test'
import { LiveFollowUpGuard } from '../desktop/live/follow-up.mjs'

function readOnlyAfterInterruption(text) {
  const guard = new LiveFollowUpGuard()
  guard.interrupt()
  guard.finishModelTurn()
  guard.transcript(text, { final: true })
  return guard.readOnly
}

test('a clear Portuguese or Spanish request is accepted after an interruption', () => {
  for (const text of [
    'Limpar marcações', 'Limpe as anotações', 'Abra a calculadora', 'Abre a calculadora.', 'Por favor, abra a calculadora', 'Abra a calculadora, por favor.',
    'Pode abrir a calculadora?', 'Você pode fechar a janela?', 'Clique em Salvar', 'Clica no botão Cancelar',
    'Clique no botão que diz Enviar', 'Pesquise o preço do dólar', 'Pesquise como fazer pão', 'Digite bom dia',
    'Selecione a segunda opção', 'Role para baixo', 'Clique no X', 'Agora feche a aba', 'Clique em Salvar, feche a janela',
    'Abre la calculadora', 'Abrí la calculadora', '¿Puedes abrir la calculadora?', 'Haz clic en Guardar',
    'Hacé clic en Guardar', 'Cierra la ventana', 'Busca vuelos a Madrid', 'Escribe buenos días', 'Ve a la segunda pestaña',
  ]) assert.equal(readOnlyAfterInterruption(text), false, text)
})

test('Portuguese trocar accepts the imperative and a polite request after an interruption', () => {
  for (const text of ['Troca para a agenda', 'Troque para a agenda', 'Pode trocar para a agenda?'])
    assert.equal(readOnlyAfterInterruption(text), false, text)
})

test('Portuguese trocar does not release an interruption for a question or withdrawal', () => {
  for (const text of ['Troca para a agenda?', 'Não troca para a agenda', 'Troca para a agenda, não',
    'Troca para a agenda se der', 'Troca para a agenda deu certo', 'Troca para'])
    assert.equal(readOnlyAfterInterruption(text), true, text)
})

test('Portuguese and Spanish questions, reports and withdrawals stay read-only', () => {
  for (const text of [
    'Abriu a calculadora?', 'Qual botão você clicou', 'O que você abriu', 'Abre a calculadora?', 'Abra', 'Abra a', 'Clique em',
    'Clique em Salvar deu certo', 'Clique foi feito', 'Clique no', 'Clique não', 'Clique no botão, não', 'Clique no botão Salvar depois', 'Clicou em Salvar', 'Abra a calculadora, não', 'Não abra a calculadora',
    'Abra a calculadora, não envie', 'Abra a calculadora, cancela', 'Abra a calculadora se der', 'Abra a calculadora né',
    'Pesquisa o que', 'Pode ver o botão Salvar?', 'Já abriu a calculadora', 'Por que clicou em Salvar', 'Abra a calculadora ou a agenda',
    '¿Abre la calculadora?', 'Abre la calculadora no', 'Abre la calculadora, no la cierres', 'No abras la calculadora',
    'Qué botón pulsaste', 'Haz clic en', 'Haz clic en Guardar funcionó', 'Abre la calculadora si puedes', 'Busca qué',
    'Clique no botão Salvar, desisti', 'Clique em Salvar, nada disso', 'Abre a calculadora sozinha', 'Abre la calculadora, olvídalo',
    'Abre la calculadora o la cierro', 'Abre la calculadora verdad', 'Ya abrió la calculadora', 'Abre la calculadora, mejor no',
  ]) assert.equal(readOnlyAfterInterruption(text), true, text)
})

test('an unfinished target in any Portuguese or Spanish clause keeps the guard read-only', () => {
  for (const text of [
    'Abra a agenda, feche o', 'Abra a agenda, clique em', 'Abre la agenda, cierra la',
    'Abra a agenda, feche', 'Abre la agenda, haz clic en',
    'Abra a agenda, clique no botão e', 'Abra a agenda, feche o, clique em Salvar',
  ]) assert.equal(readOnlyAfterInterruption(text), true, text)
})

test('questions following an action request without ASR punctuation stay read-only', () => {
  for (const text of [
    'Abra a agenda o que aconteceu', 'Abre la agenda qué pasó', 'Abra a agenda você abriu',
    'Clique em Salvar você clicou', 'Abre la ventana qué hiciste',
    'Por favor clicar abre o menu?', 'Clicar abre o menu, por favor?',
  ]) assert.equal(readOnlyAfterInterruption(text), true, text)
})

test('compound and polite commands still qualify, with quoted questions or withdrawals as literal text', () => {
  for (const text of [
    'Clique no botão, clique no campo', 'Clica no botão, clica no campo',
    'Por favor, pode abrir a janela?', 'Pode abrir a agenda, por favor?',
    'Clique em Salvar, feche a janela', 'Abra o arquivo que você abriu',
    'Pesquise como fazer pão', 'Pesquise o que aconteceu na votação',
    'Pesquise "por que a água ferve?"', 'Digite "não abra a agenda"', 'Clique no botão "Não"',
  ]) assert.equal(readOnlyAfterInterruption(text), false, text)
  for (const text of [
    'Clique no botão, clique no', 'Clique no botão, não clique no campo',
    'Clique no botão, clique no campo, não', 'Clique no botão, clique no campo?',
    'Por favor, pode abrir a janela se der?',
  ]) assert.equal(readOnlyAfterInterruption(text), true, text)
})

test('canonical equivalents of a withdrawal stay read-only after interruption', () => {
  for (const text of ['Abra a agenda não', 'Clique em Salvar, não', 'Abre la agenda jamás']) {
    assert.equal(readOnlyAfterInterruption(text.normalize('NFC')), true, text)
    assert.equal(readOnlyAfterInterruption(text.normalize('NFD')), true, text)
  }
})

test('explicit withdrawals and pauses are not new localized requests', () => {
  for (const text of [
    'Abra a agenda de jeito nenhum', 'Abra a agenda aguarde', 'Abra a agenda pera aí',
    'Clique em Salvar eu mudei de ideia', 'Envie o email mudei de opinião',
    'Envía el correo cancélalo', 'Abre la agenda cancelala ahora', 'Envíe los archivos cancélelos',
    'Abre la agenda cambio de opinión', 'Abre la agenda cambié de idea',
    'Abre la agenda de ninguna manera', 'Abre la agenda aguarda', 'Abre la agenda un momento',
  ]) assert.equal(readOnlyAfterInterruption(text), true, text)
})

test('a localized command-shaped ASR question is not authorization', () => {
  for (const text of [
    'Clicar em Salvar abre o menu', 'Abrir a calculadora quanto tempo leva',
    'Clique em Salvar qual a próxima etapa', 'Pode clicar em Salvar você tem certeza?',
    'Abre la agenda qué opción elegiste', 'Abrir la calculadora cuánto tiempo tarda',
    'Puedes hacer clic en Guardar estás seguro?',
    'Clique em Salvar o que aconteceu e feche a janela',
    'Abre la agenda qué opción elegiste y cierra la ventana',
  ]) assert.equal(readOnlyAfterInterruption(text), true, text)
})

test('incomplete coordinated requests cannot release the gate', () => {
  for (const text of [
    'Abra a agenda, clique em um dos', 'Abra a agenda e clique em um dos',
    'Abra a agenda e selecione a primeira das', 'Abre la agenda y haz clic sobre',
    'Abra a agenda e clique em um dos e feche a janela',
    'Abre la agenda y haz clic sobre y cierra la ventana',
    'Abre la agenda y haz clic', 'Abre la agenda y hacé clic',
    'Abre la agenda y haga un clic', 'Abre la agenda y haz un clic y cierra la ventana',
    'Abra a agenda e dê um clic',
    'Abra a agenda e role', 'Abre la agenda y desplaza',
    'Abra a agenda e então clique', 'Abre la agenda y luego haz clic',
    'Digite "bom dia" e feche', 'Pesquise "pão" e feche',
    'Escribe "buenos días" y haz clic',
  ]) assert.equal(readOnlyAfterInterruption(text), true, text)
})

test('complete coordinates, quoted labels and literal values remain eligible for review', () => {
  for (const text of [
    'Abra a agenda e clique em Salvar', 'Abre la agenda y haz clic en Guardar',
    'Abre la carpeta "agenda y haz clic"', 'Escribe agenda y haz clic',
    'Digite "bom dia e feche"', 'Pesquise "pão e feche"',
    'Escribe "buenos días y haz clic"', 'Digite "bom dia" e clique em Salvar',
    'Abre la agenda y luego haz clic en Guardar', 'Abra a agenda e então role para baixo',
    'Clique em "Salvar e Fechar"', 'Abra a pasta pão e mel', 'Abre la carpeta pan y vino',
    'Digite "mudei de ideia"', 'Escribe "cancélalo"', 'Haz clic en "Cambio de opinión"',
    'Digite aguarde', 'Escribe un momento', 'Pesquise de jeito nenhum',
    'Clique em "Não"', 'Clique em "Aguarde"', 'Clique em "De jeito nenhum"',
    'Haz clic en "Un momento"', 'Digite "aguarde de jeito nenhum"',
    'Escribe "un momento, qué opción elegiste?"',
    'Pesquise quanto tempo leva para fermentar pão',
    'Busca cuánto tiempo tarda el vuelo', 'Digite qual a próxima etapa',
    'Abra o arquivo que você abriu', 'Abre el archivo que abriste',
  ]) assert.equal(readOnlyAfterInterruption(text), false, text)
})
