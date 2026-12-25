const assert = require('node:assert/strict')
const test = require('node:test')
const { h, nextTick, reactive } = require('vue')
const { loadCoverImage } = require('../scripts/test-utils/cover-image')
const { mountNodes } = require('../scripts/test-utils/mount-nodes')

test('a cover that can not be loaded gives way to an icon, until there is another one or the connection is back', async t => {
  const connection = new EventTarget()
  const CoverImage = loadCoverImage(connection)
  const covers = reactive([{ src: 'first.jpg' }, { src: 'second.jpg', icon: 'ui-heart' }, { src: '' }])
  const { root, unmount } = mountNodes({ render: () => h('ul', covers.map(props => h('li', [h(CoverImage, props)]))) }, {}, app => {
    app.component('SvgIcon', { props: ['name'], render() { return h('i', { name: this.name }) } })
  })
  t.after(unmount)
  const boxes = () => root.findAll(node => node.type == 'li')
  const shown = () => boxes().map(box => box.children.map(({ props }) => props.src ?? props.name).join())
  const fail = async index => {
    boxes()[index].find(node => node.type == 'img').fire('error')
    await nextTick()
  }
  assert.deepEqual(shown(), ['first.jpg', 'second.jpg', 'ui-disc'])

  await fail(0)
  await fail(1)
  assert.deepEqual(shown(), ['ui-disc', 'ui-heart', 'ui-disc'])

  covers[0].src = 'third.jpg'
  await nextTick()
  assert.deepEqual(shown(), ['third.jpg', 'ui-heart', 'ui-disc'])

  const [loaded] = boxes()[0].children
  connection.dispatchEvent(new Event('online'))
  await nextTick()
  assert.deepEqual(shown(), ['third.jpg', 'second.jpg', 'ui-disc'])
  assert.equal(boxes()[0].children[0], loaded, 'a cover that is there stays as it is')
  await fail(1)
  assert.deepEqual(shown(), ['third.jpg', 'ui-heart', 'ui-disc'])
})
