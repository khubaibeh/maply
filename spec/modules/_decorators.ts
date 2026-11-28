type Sections = ReadonlyArray<string>

export type ModuleFn = (...deps: never[]) => Sections

type ModuleMethod = (this: unknown, ...deps: never[]) => Sections
type WorkflowMethod = (this: unknown, ...args: never[]) => unknown
type CallMethod = (this: unknown, ...parts: never[]) => void

export interface Part<Shape> {
  [Symbol.iterator](): Iterator<Part<Shape>, Shape>
}

export type Client<Group> = {
  readonly [Name in keyof Group as Group[Name] extends CallMethod ? Name : never]: Group[Name] extends (
    ...args: infer Args
  ) => Iterator<unknown, infer Result>
    ? (...args: Args) => Result
    : never
}

export interface Task<Result> {
  [Symbol.iterator](): Iterator<Task<Result>, Result>
}

export type TaskClient<Group> = {
  readonly [Name in keyof Group as Group[Name] extends CallMethod ? Name : never]: Group[Name] extends (
    ...args: infer Args
  ) => Iterator<unknown, infer Result>
    ? (...args: Args) => Task<Result>
    : never
}

export const Module = <F extends ModuleMethod>(module: F, context: ClassMethodDecoratorContext) => module

export const Workflow = <F extends WorkflowMethod>(workflow: F, context: ClassMethodDecoratorContext) => workflow