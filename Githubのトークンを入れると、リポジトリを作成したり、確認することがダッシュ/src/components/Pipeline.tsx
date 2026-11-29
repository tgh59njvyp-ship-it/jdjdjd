import { FolderGit2, Github, Rocket } from 'lucide-react';

export default function Pipeline() {
  return <div className="pipeline" aria-hidden="true">
    <svg className="pipeline-lines" viewBox="0 0 480 200" fill="none">
      <defs><pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0v20" stroke="#a6b2fc" strokeOpacity=".15"/></pattern><mask id="grid-mask"><rect width="480" height="200" rx="48" fill="#fff"/></mask></defs>
      <rect x="8" y="0" width="472" height="200" fill="url(#grid)" mask="url(#grid-mask)"/>
      <path d="M6 146h52l24-24h29m34-22h77m40 0h41l23-27h24m42 0h40l28-28m-212 82v26h62l23 23h65m-278-54v43H69m298-71v32h46l27 27h35" stroke="#939ff4" strokeOpacity=".45" strokeWidth="1.2"/>
      <path d="M146 100h75m41 0h41l23-27h24" stroke="#c8ccff" strokeWidth="1.6" strokeDasharray="4 5"/>
      <g fill="#29295c" stroke="#b7b7ff" strokeOpacity=".65"><circle cx="7" cy="146" r="3"/><circle cx="69" cy="165" r="3"/><circle cx="460" cy="45" r="3"/><circle cx="399" cy="176" r="3"/><circle cx="473" cy="153" r="3"/></g>
    </svg>
    <div className="node node-repo"><FolderGit2 size={24}/></div>
    <div className="node node-git"><Github size={30}/></div>
    <div className="node node-rocket"><Rocket size={23}/></div>
    <div className="node-label label-repo">SOURCE</div><div className="node-label label-git">GITHUB</div><div className="node-label label-rocket">DEPLOY</div>
  </div>;
}
