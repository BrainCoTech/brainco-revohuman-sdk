export async function precision(fig,api){
  const source=fig.querySelector('.br-results table');
  const metrics=fig.querySelector('.six-metrics');
  const rows=[...source.rows];
  const means=[...rows[1].cells].slice(1).map(cell=>Number(cell.textContent));
  const max=Math.max(...means);
  rows.forEach((row,i)=>{
    const line=document.createElement('div');
    line.setAttribute('role','row');
    if(i===1)line.className='six-mean';
    [...row.cells].forEach((cell,j)=>{
      const label=document.createElement('span');
      label.setAttribute('role',!i?'columnheader':!j?'rowheader':'cell');
      label.textContent=cell.textContent.trim().replace(' (Ours)','').replace('Metric (mm)','mm').replace('Task range','Range');
      if(i===1&&j)label.style.setProperty('--extent',100*means[j-1]/max+'%');
      line.append(label);
    });
    metrics.append(line);
  });
  const view=await api.view(fig.querySelector('.br-stage'),null,true);
  return {step(t){view?.update(null,t);}};
}
