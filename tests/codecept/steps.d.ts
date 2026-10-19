/// <reference types='codeceptjs' />
type AppHelper = InstanceType<typeof import('./helpers/AppHelper').default>;

declare namespace CodeceptJS {
  interface SupportObject { I: I, current: any }
  interface Methods extends Playwright, AppHelper {}
  interface I extends WithTranslation<Methods> {}
  namespace Translation {
    interface Actions {}
  }
}
