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
    'Abra a calculadora', 'Abre a calculadora.', 'Por favor, abra a calculadora', 'Abra a calculadora, por favor.',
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
