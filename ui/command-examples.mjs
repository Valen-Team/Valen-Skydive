// Each pair changes one part of a phrase and lets the user predict the second route.
export const examples = {
  pt: [
    {
      name: 'Conta simples',
      first: '12 + 7',
      second: '12 + 8',
      note: 'Os dois cálculos são locais. Confira como a resposta muda quando você troca um número.',
    },
    {
      name: 'Cancelar',
      first: 'Clique em Salvar',
      second: 'Clique em Salvar, não, pare',
      note: 'A desistência no fim da frase interrompe o pedido. As palavras depois da vírgula importam.',
    },
    {
      name: 'Nome de botão',
      first: 'Pare.',
      second: 'Clique no botão Pare',
      note: 'Na segunda frase, “Pare” faz parte do nome do botão. O atalho de cancelamento não se aplica.',
    },
    {
      name: 'Pedido condicional',
      first: '24 / 3',
      second: '24 / 3 se o total estiver certo',
      note: 'Uma condição exige contexto. O cálculo isolado tem resposta local.',
    },
    {
      name: 'Entrada inválida',
      first: '20 / 4',
      second: '20 / 0',
      note: 'A divisão por zero é rejeitada pelo cálculo local. Tente um divisor diferente de zero.',
    },
    {
      name: 'Pontuação',
      first: 'Não clique!',
      second: 'não clique',
      note: 'As duas frases são desistências. Maiúsculas e exclamação não mudam essa leitura.',
    },
  ],
  en: [
    {
      name: 'Distance',
      first: 'Scroll down 200',
      second: 'Scroll down 400',
      note: 'The direction stays the same. Changing the number changes the distance in pixels.',
    },
    {
      name: 'Conditions',
      first: 'Scroll down',
      second: 'Scroll down if the page is ready',
      note: 'A shortcut cannot check this condition. The whole request needs context.',
    },
    {
      name: 'Cancel',
      first: 'Click Save',
      second: 'Click Save, never mind',
      note: 'A withdrawal at the end cancels the request. Try removing the last two words.',
    },
    {
      name: 'Polite requests',
      first: 'New tab',
      second: 'Please open a new tab',
      note: 'Both phrases map to the same keyboard shortcut.',
    },
    {
      name: 'Invalid input',
      first: '20 / 4',
      second: '20 / 0',
      note: 'The local calculator rejects division by zero. Try a nonzero divisor.',
    },
    {
      name: 'Search',
      first: 'Find',
      second: 'Find then type "Moon"',
      note: 'The quoted phrase adds a typing step after the search shortcut.',
    },
  ],
  es: [
    {
      name: 'Distancia',
      first: 'Desplaza abajo 200',
      second: 'Desplaza abajo 400',
      note: 'La dirección es la misma. El número cambia la distancia en píxeles.',
    },
    {
      name: 'Condiciones',
      first: 'Desplaza abajo',
      second: 'Desplaza abajo si la página está lista',
      note: 'El atajo no puede comprobar la condición. Se necesita el contexto de la solicitud.',
    },
    {
      name: 'Cancelar',
      first: 'Abre el documento',
      second: 'Abre el documento, mejor no',
      note: 'La última parte cancela la solicitud. Prueba a quitar las dos últimas palabras.',
    },
    {
      name: 'Pedir por favor',
      first: 'Nueva pestaña',
      second: 'Por favor, abrir una nueva pestaña',
      note: 'Ambas frases llevan al mismo atajo de teclado.',
    },
    {
      name: 'Datos inválidos',
      first: '20 / 4',
      second: '20 / 0',
      note: 'La calculadora local rechaza la división por cero. Prueba con otro divisor.',
    },
    {
      name: 'Dirección',
      first: 'Desplaza arriba 300',
      second: 'Desplaza abajo 300',
      note: 'El signo de la distancia vertical indica la dirección del desplazamiento.',
    },
  ],
  zh: [
    {
      name: '滚动距离',
      first: '向下滚动 200',
      second: '向下滚动 400',
      note: '方向不变，数字决定滚动的像素距离。',
    },
    {
      name: '附加条件',
      first: '向下滚动',
      second: '如果页面准备好了就向下滚动',
      note: '快捷指令无法判断条件，需要结合上下文处理整个请求。',
    },
    {
      name: '取消操作',
      first: '点击保存',
      second: '点击保存，算了',
      note: '末尾的“算了”会取消请求。试试去掉最后两个字。',
    },
    {
      name: '礼貌用语',
      first: '新建标签页',
      second: '请新建一个标签页',
      note: '两种说法对应相同的键盘快捷键。',
    },
    {
      name: '无效输入',
      first: '20 / 4',
      second: '20 / 0',
      note: '本地计算器拒绝除以零。请换一个非零除数。',
    },
    {
      name: '查找',
      first: '查找',
      second: '查找，然后输入“月亮”',
      note: '带引号的内容会在查找快捷键后增加一个输入步骤。',
    },
  ],
}
