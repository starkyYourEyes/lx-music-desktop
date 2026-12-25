const { createRenderer } = require('vue')

/** A plain object in place of a DOM element, with what the components under test ask of one. */
class TestNode {
  constructor(type, text = '') {
    this.type = type
    this.text = text
    this.parent = null
    this.children = []
    this.props = {}
    this.style = {} // for v-show
    this.rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }
  }

  /** As with a real element, a ref to a node gives the node itself and not a reactive copy. */
  get [Symbol.toStringTag]() { return 'HTMLElement' }
  get tagName() { return this.type.toUpperCase() }
  get textContent() { return this.text + this.children.map(child => child.textContent).join('') }
  get label() { return this.props['aria-label'] }
  get parentNode() { return this.parent }
  get classList() {
    const names = String(this.props.class ?? '').split(/\s+/).filter(Boolean)
    const set = list => { this.props.class = list.join(' ') }
    return {
      contains: name => names.includes(name),
      add: name => { set([...names.filter(item => item != name), name]) },
      remove: name => { set(names.filter(item => item != name)) },
    }
  }

  getBoundingClientRect() { return this.rect }
  /** A test that asks where the focus is has to provide `global.document`. */
  focus() { if (global.document) global.document.activeElement = this }
  scrollTo(left, top) { this.scrollTop = typeof left == 'object' ? left.top ?? this.scrollTop : top }
  showPopover() { this.fire('toggle', { newState: 'open' }) }
  hidePopover() { this.fire('toggle', { newState: 'closed' }) }
  closest(type) { return this.type == type ? this : this.parent?.closest(type) ?? null }
  contains(node) { return node == this || (!!node?.parent && this.contains(node.parent)) }

  findAll(match) {
    return this.children.flatMap(child => [...(match(child) ? [child] : []), ...child.findAll(match)])
  }

  find(match) { return this.findAll(match)[0] ?? null }

  /** Knows only `[name="value"]`, alone, combined and negated with `:not()`. */
  querySelectorAll(selector) {
    const conditions = [...selector.matchAll(/(:not\()?\[([\w-]+)="([^"]*)"\]\)?/g)]
    return this.findAll(node => conditions.every(([, not, name, value]) => (String(node.props[name]) == value) != !!not))
  }

  hasClass(name) { return String(this.props.class ?? '').split(/\s+/).includes(name) }

  /** Calls the listeners of this node and then those of its ancestors, as a browser does. */
  fire(name, event = {}) {
    event.target = this
    event.stopPropagation = () => { event.isStopped = true }
    event.preventDefault = () => { event.defaultPrevented = true }
    const listenerName = `on${name[0].toUpperCase()}${name.slice(1)}`
    for (let node = this; node && !event.isStopped; node = node.parent) {
      event.currentTarget = node
      for (const listener of [node.props[listenerName], node.props[`${listenerName}Passive`]].flat()) listener?.(event)
    }
    return event
  }
}

// Where a teleport goes: into the page that was mounted last.
let lastRoot = null

const renderer = createRenderer({
  querySelector: () => lastRoot,
  createElement: type => new TestNode(type),
  createText: text => new TestNode('#text', text),
  createComment: () => new TestNode('#comment'),
  setText(node, text) { node.text = text },
  setElementText(node, text) { node.children = text ? [new TestNode('#text', text)] : [] },
  patchProp(node, key, _, value) {
    node.props[key] = value
    if (key == 'value') node.value = value // what a field shows
  },
  insert(node, parent, anchor) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = parent
    parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, node)
  },
  remove(node) {
    node.parent?.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = null
  },
  parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
})

const classNames = new Proxy({}, { get: (_, name) => typeof name == 'string' ? name : undefined })

/**
 * Mounts a component without a browser. CSS module classes keep their own names and `$t` returns the key.
 * `setUp` gets the app before it is mounted, to register the components that the template uses.
 */
const mountNodes = (component, props, setUp = () => {}) => {
  const app = renderer.createApp(component, props)
  app.config.globalProperties.$style = classNames
  app.config.globalProperties.$t = key => key
  setUp(app)
  const root = lastRoot = new TestNode('#root')
  const instance = app.mount(root)
  return { root, instance, unmount: () => { app.unmount() } }
}

module.exports = { mountNodes, classNames }
