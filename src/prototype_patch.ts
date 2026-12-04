/*
 * @kevinjohn/adonisjs-lucid-soft-delete
 *
 * (c) 2026 Kevinjohn Gallagher
 *
 * For the full copyright and license information, please view the LICENSE.md
 * file that was distributed with this source code.
 */

import { InvalidArgumentsException } from '@adonisjs/core/exceptions'
import { wrapModePropagation } from './propagation.ts'
import { wrapSubQueryScope } from './sub_query_scope.ts'

type Builder = {
  prototype: object
  macro(name: string, value: unknown): void
}

type Patch = { name: string; previous?: PropertyDescriptor } & (
  { kind: 'wrapper'; value: object } | { kind: 'macro'; value: unknown }
)

const WRAPPED_METHOD = Symbol.for('@kevinjohn/adonisjs-lucid-soft-delete/wrapped-method')
type WrappedMethod = { [WRAPPED_METHOD]?: string }

function planWrapper<Method extends object>(
  prototype: Record<string, unknown>,
  name: string,
  wrap: (original: Method) => Method
): Patch[] {
  const original = prototype[name]
  if (typeof original !== 'function')
    throw new InvalidArgumentsException(`Expected a query builder method: ${name}`)
  if ((original as WrappedMethod)[WRAPPED_METHOD] === name) return []

  const value = wrap(original as Method)
  Object.defineProperty(value, WRAPPED_METHOD, { value: name })
  return [
    { kind: 'wrapper', name, value, previous: Object.getOwnPropertyDescriptor(prototype, name) },
  ]
}

/**
 * Register the wrappers and macros together. A failed registration restores each prototype
 * property Lucid's macro API or a wrapper may already have changed. Wrappers and macros carry a
 * global marker, so a second package copy leaves the first copy's registration in place.
 */
export function installQueryBuilderPatch(builder: Builder, macros: Record<string, object>): void {
  const prototype = builder.prototype as Record<string, unknown>
  const patches = [
    ...planWrapper(prototype, 'applyQueryFlags', wrapModePropagation),
    ...planWrapper(prototype, 'applyWhere', wrapSubQueryScope),
  ]
  for (const [name, value] of Object.entries(macros)) {
    // The first package copy to register keeps its macros, as it keeps its wrappers.
    if ((prototype[name] as WrappedMethod | undefined)?.[WRAPPED_METHOD] === name) continue
    if ((value as WrappedMethod)[WRAPPED_METHOD] !== name) {
      Object.defineProperty(value, WRAPPED_METHOD, { value: name })
    }
    patches.push({
      kind: 'macro',
      name,
      value,
      previous: Object.getOwnPropertyDescriptor(prototype, name),
    })
  }

  const attempted: Patch[] = []
  try {
    for (const patch of patches) {
      const { name, value, previous } = patch
      if (patch.kind === 'macro') {
        // A macro can assign its property and then throw.
        attempted.push(patch)
        builder.macro(name, value)
        continue
      }

      Object.defineProperty(prototype, name, {
        configurable: previous?.configurable ?? true,
        enumerable: previous?.enumerable ?? false,
        writable: previous?.writable ?? true,
        value,
      })
      attempted.push(patch)
    }
  } catch (error) {
    for (const { name, previous } of attempted.reverse()) {
      if (previous) Object.defineProperty(prototype, name, previous)
      else delete prototype[name]
    }
    throw error
  }
}
