// Synthetic shape-only fixture. Uses reserved example domains and never enters an operational workspace.
export const dossier = {
  summary:'Synthetic test dossier',gaps:[],
  sources:[{key:'SRC',url:'https://example.com/source',title:'Synthetic source',publisher:'Fixture publisher',
    accessed_at:'2026-01-01',locator:'Section 2',evidence_summary:'Synthetic excerpt.',rights_notes:'Test only.',primary:true}],
  claims:[{key:'C1',text:'Synthetic claim for a test only.',materiality:'material',source_keys:['SRC']}],
};
export const narrative = {
  hook:'Synthetic test hook.',sections:[{heading:'Example',narration:'This is a synthetic claim.',claim_keys:['C1']}],
  ending:'Synthetic ending.',unresolved_claims:[],
};
export const review = {findings:[{claim_key:'C1',verdict:'supported',evidence_locator:'Section 2',reason:'Fixture match',severity:'material',fix:''}],overall_verdict:'supported',gaps:[]};
export const storyboard = {scenes:[{id:'SC1',start_sec:0,duration_sec:30,narration:'Narration.',visual_type:'diagram',visual_brief:'Draw a diagram.',
  claim_keys:['C1'],asset_requirements:'Original diagram',license_status:'original_planned'}],estimated_duration:30};
