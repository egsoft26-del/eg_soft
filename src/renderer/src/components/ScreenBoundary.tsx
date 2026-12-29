import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'

// حدود الشاشة: أي خطأ في رسم شاشة بيتحبس جوه الشاشة دي، فباقي البرنامج (الشريط العلوي،
// رسالة الترخيص، رسالة الاتصال) بيفضل شغال، والمستخدم يشوف رسالة واضحة وزر إعادة محاولة
// بدل ما الشاشة كلها تبيض أو تفضل ميتة.
type Props = { children: ReactNode; title: string; onRetry?: () => void }
type State = { message: string; attempt: number }

export default class ScreenBoundary extends Component<Props, State> {
  state: State = { message: '', attempt: 0 }

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { message: error instanceof Error ? error.message : String(error || 'خطأ غير معروف') }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // الخطأ بيتسجل في الكونسول زي ما هو، لكن ما بيمنعش باقي الشاشات من الشغل.
    console.error('[screen]', error, info.componentStack)
  }

  private retry = () => {
    this.setState(state => ({ message: '', attempt: state.attempt + 1 }))
    this.props.onRetry?.()
  }

  render() {
    if (!this.state.message) return <div key={this.state.attempt} className="screen-boundary-body">{this.props.children}</div>
    return <section className="screen-boundary" dir="rtl" role="alert">
      <div className="screen-boundary-icon"><AlertTriangle size={22}/></div>
      <div className="screen-boundary-text">
        <h2>تعذر عرض {this.props.title}</h2>
        <p>حصل خطأ في الشاشة دي بس، وباقي البرنامج شغال عادي. تقدر تحاول تفتحها تاني من غير ما تقفل البرنامج.</p>
        <small>{this.state.message}</small>
      </div>
      <button type="button" className="screen-boundary-retry" onClick={this.retry}><RefreshCw size={15}/> إعادة المحاولة</button>
    </section>
  }
}
