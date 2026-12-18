import Arrive from '../../components/Arrive';
import Disclaimer from '../../components/Disclaimer';
import Sidebar from '../../components/Sidebar';
import StatusBar from '../../components/StatusBar';
import Ticker from '../../components/Ticker';

export default function HqLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="shell">
      <Sidebar />
      <div className="shell-main">
        <header className="topbar">
          <Ticker />
        </header>
        <main className="content">{children}</main>
        <Disclaimer />
      </div>
      <StatusBar />
      <Arrive />
    </div>
  );
}
