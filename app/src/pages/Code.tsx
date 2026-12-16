import { Link } from 'react-router-dom'
import { CODE_WIDGETS } from './widgetMaps'

export default function Code() {
  return (
    <main className="page">
      <div className="container widgets-page">
        <h1 className="h1">Computer Science</h1>

        <h2 className="h5 eyebrow" style={{ marginTop: '2rem' }}>Websites &amp; Hosting</h2>
        <div className="widgets-grid">
          {['website-anatomy', 'website-hosting'].map(slug => {
            const w = CODE_WIDGETS[slug as keyof typeof CODE_WIDGETS]
            return (
              <Link key={slug} className="widget-card" to={`/code/${slug}`}>
                <div className="title-row">
                  <h3>{w.title}</h3>
                </div>
                <p>{w.blurb}</p>
                <span className="button">Open</span>
              </Link>
            )
          })}
        </div>

        <h2 className="h5 eyebrow" style={{ marginTop: '2rem' }}>Memory &amp; Data Structures</h2>
        <div className="widgets-grid">
          <Link className="widget-card" to="/code/array-list">
            <div className="title-row">
              <h3>Java ArrayList: Memory Visualizer</h3>
            </div>
            <p>See allocation, growth, and shifting as you add or remove elements from an ArrayList.</p>
            <span className="button">Open</span>
          </Link>

          <Link className="widget-card" to="/code/binary-explorer">
            <div className="title-row">
              <h3>Binary Interpretation Explorer</h3>
            </div>
            <p>See how the exact same bits can represent integers, characters, hex values, and booleans.</p>
            <span className="button">Open</span>
          </Link>

          {['singly-linked-list'].map(slug => {
            const w = CODE_WIDGETS[slug as keyof typeof CODE_WIDGETS]
            return (
              <Link key={slug} className="widget-card" to={`/code/${slug}`}>
                <div className="title-row">
                  <h3>{w.title}</h3>
                </div>
                <p>{w.blurb}</p>
                <span className="button">Open</span>
              </Link>
            )
          })}

          <Link className="widget-card" to="/code/objects-static">
            <div className="title-row">
              <h3>Java Objects &amp; Static Methods: Visual Memory</h3>
            </div>
            <p>Create objects on the Heap, add static methods to the classes in the Method Area, then call both kinds of method and watch the Java and the console update.</p>
            <span className="button">Open</span>
          </Link>

          <Link className="widget-card" to="/code/file-system-tree">
            <div className="title-row">
              <h3>File System Tree: Commands and Objects</h3>
            </div>
            <p>Run mkdir, touch, cd, ls and the other Navigator commands in a terminal and watch them build and walk a tree of FolderNode and FileNode objects, one layer at a time.</p>
            <span className="button">Open</span>
          </Link>

          <Link className="widget-card" to="/code/binary-search-tree">
            <div className="title-row">
              <h3>Binary Search Tree: Leaning and Rebalancing</h3>
            </div>
            <p>Add and remove values and watch the tree grow and lean. Switch rebalancing on to see each AVL rotation one link at a time, or off to see the same values make a stick.</p>
            <span className="button">Open</span>
          </Link>

          <Link className="widget-card" to="/code/huffman-coding">
            <div className="title-row">
              <h3>Huffman Coding: Build the Tree, Squeeze the Bits</h3>
            </div>
            <p>Count the letters of a message, build a tree by joining the two lightest pieces, and watch the message shrink into bits and back. Ends with a tree to build and a secret word to decode on your own.</p>
            <span className="button">Open</span>
          </Link>
        </div>

        <h2 className="h5 eyebrow" style={{ marginTop: '2rem' }}>Cryptography</h2>
        <div className="widgets-grid">
          <Link className="widget-card" to="/code/sha1-flow-explorer">
            <div className="title-row">
              <h3>SHA-1 Flow Explorer</h3>
            </div>
            <p>Watch text turn into bits, then move through padding, chunks, 80 rounds, and the final fingerprint.</p>
            <span className="button">Open</span>
          </Link>

          <Link className="widget-card" to="/code/rsa-cracker">
            <div className="title-row">
              <h3>Cracking RSA: Period Finding &amp; Quantum Interference</h3>
            </div>
            <p>Build a toy RSA lock, watch the powers of a random number loop back to 1, split the period to expose the primes, then see a quantum computer read the same period off an interference pattern.</p>
            <span className="button">Open</span>
          </Link>

          {['rsa-encryption', 'shamir'].map(slug => {
            const w = CODE_WIDGETS[slug as keyof typeof CODE_WIDGETS]
            return (
              <Link key={slug} className="widget-card" to={`/code/${slug}`}>
                <div className="title-row">
                  <h3>{w.title}</h3>
                </div>
                <p>{w.blurb}</p>
                <span className="button">Open</span>
              </Link>
            )
          })}
        </div>

        <h2 className="h5 eyebrow" style={{ marginTop: '2rem' }}>Git Internals</h2>
        <div className="widgets-grid">
          {['blob-creation'].map(slug => {
            const w = CODE_WIDGETS[slug as keyof typeof CODE_WIDGETS]
            return (
              <Link key={slug} className="widget-card" to={`/code/${slug}`}>
                <div className="title-row">
                  <h3>{w.title}</h3>
                </div>
                <p>Git internals and content-addressable storage.</p>
                <span className="button">Open</span>
              </Link>
            )
          })}

          <Link className="widget-card" to="/code/index-tree">
            <div className="title-row">
              <h3>Index → Tree Files</h3>
            </div>
            <p>Turn a flat Git index into tree files bottom-up, one directory at a time, and watch the working list collapse to the root tree.</p>
            <span className="button">Open</span>
          </Link>
        </div>

        <h2 className="h5 eyebrow" style={{ marginTop: '2rem' }}>Blockchain &amp; Smart Contracts</h2>
        <div className="widgets-grid">
          <Link className="widget-card" to="/code/vyper-framework">
            <div className="title-row">
              <h3>Vyper Framework: On-chain NFTs &amp; ERC-20</h3>
            </div>
            <p>Deploy Vyper contracts (NFT minter + ERC-20) and mint on-chain images from your wallet on Sepolia, Arbitrum Sepolia, mainnet, or Animechain.</p>
            <span className="button">Open</span>
          </Link>
        </div>

        <h2 className="h5 eyebrow" style={{ marginTop: '2rem' }}>Legacy Resources</h2>
        <div className="widgets-grid">
          <a className="widget-card" href="/static/code/index.html">
            <div className="title-row">
              <h3>Legacy CS Index</h3>
            </div>
            <p>Open the original static index page containing all legacy computer science widgets.</p>
            <span className="button">Open</span>
          </a>
        </div>
      </div>
    </main>
  )
}
